/**
 * import-spec-question-bank.ts
 * Reads "Specification Question Bank.docx" and imports every spec-section
 * question table into public.spec_question_bank via the Supabase JS client.
 *
 * Document structure (one Heading1 paragraph per section, immediately
 * followed by one table):
 *   "05 40 00 — Cold-Formed Metal Framing"          <- section_code / section_name
 *   [ Topic | Pin-point question ]                  <- table header (ignored)
 *   [ "Design responsibility" | "Is the CFMF..." ]  <- table row -> topic / question
 *   ...
 *
 * Run: npm run import-spec-question-bank
 *
 * Requires env vars: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 * (loaded from .env.local if present, falling back to .env)
 */

import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import * as dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve('.env.local') });
dotenv.config({ path: path.resolve('.env') });

const TABLE = 'spec_question_bank';
const CHUNK_SIZE = 200;
const DOC_FILENAME = 'Specification Question Bank.docx';

// ─── Source file resolution ────────────────────────────────────────────────

function getDocxPath(): string {
  const projectDataPath = path.join(process.cwd(), 'data', DOC_FILENAME);
  if (fs.existsSync(projectDataPath)) return projectDataPath;

  const projectDocsPath = path.join(process.cwd(), 'documents', DOC_FILENAME);
  if (fs.existsSync(projectDocsPath)) return projectDocsPath;

  return 'C:\\Users\\navad\\Planckoff\\PlanckOff Software - Documents\\Drywall\\' + DOC_FILENAME;
}

// ─── Minimal DOCX (zip) reader — no external deps ──────────────────────────

interface ZipEntry {
  name: string;
  data: Buffer;
}

function unzipBuffer(buffer: Buffer): ZipEntry[] {
  const files: ZipEntry[] = [];
  let offset = 0;

  while (offset < buffer.length - 30) {
    const signature = buffer.readUInt32LE(offset);
    if (signature !== 0x04034b50) break;

    const compression = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const fileNameLength = buffer.readUInt16LE(offset + 26);
    const extraFieldLength = buffer.readUInt16LE(offset + 28);

    const fileName = buffer.toString('utf8', offset + 30, offset + 30 + fileNameLength);
    const dataOffset = offset + 30 + fileNameLength + extraFieldLength;

    if (dataOffset + compressedSize > buffer.length) break;

    const rawData = buffer.subarray(dataOffset, dataOffset + compressedSize);

    let fileData: Buffer;
    if (compression === 8) {
      try {
        fileData = zlib.inflateRawSync(rawData);
      } catch {
        fileData = Buffer.alloc(0);
      }
    } else if (compression === 0) {
      fileData = rawData;
    } else {
      fileData = Buffer.alloc(0);
    }

    files.push({ name: fileName, data: fileData });
    offset = dataOffset + compressedSize;
  }

  return files;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

// ─── document.xml -> paragraph/table elements ──────────────────────────────

interface DocxParagraph {
  type: 'paragraph';
  text: string;
  isHeading: boolean;
  headingLevel: number;
}

interface DocxTable {
  type: 'table';
  headers: string[];
  rows: string[][];
}

type DocxElement = DocxParagraph | DocxTable;

function parseDocxXml(xml: string): DocxElement[] {
  const elements: DocxElement[] = [];
  const tokens = xml.match(/(<[^>]+>|[^<]+)/g) || [];

  let currentParagraphText = '';
  let inParagraph = false;
  let inText = false;
  let inTable = false;
  let inRow = false;
  let inCell = false;

  let tableRows: string[][] = [];
  let currentRow: string[] = [];
  let currentCellText = '';

  let isHeading = false;
  let headingLevel = 0;

  for (const token of tokens) {
    if (token.startsWith('<')) {
      const tagNameMatch = token.match(/<\/?\w+:([^\s>\/]+)/);
      const tagName = tagNameMatch ? tagNameMatch[1] : '';
      const isClose = token.startsWith('</');

      if (tagName === 'tbl') {
        if (isClose) {
          inTable = false;
          if (tableRows.length > 0) {
            elements.push({ type: 'table', headers: tableRows[0], rows: tableRows.slice(1) });
          }
          tableRows = [];
        } else {
          inTable = true;
          tableRows = [];
        }
      } else if (tagName === 'tr') {
        if (isClose) {
          inRow = false;
          tableRows.push(currentRow);
          currentRow = [];
        } else {
          inRow = true;
          currentRow = [];
        }
      } else if (tagName === 'tc') {
        if (isClose) {
          inCell = false;
          currentRow.push(decodeXmlEntities(currentCellText.trim()));
          currentCellText = '';
        } else {
          inCell = true;
          currentCellText = '';
        }
      } else if (tagName === 'p') {
        if (isClose) {
          inParagraph = false;
          if (!inTable) {
            const trimmedText = currentParagraphText.trim();
            if (trimmedText) {
              elements.push({ type: 'paragraph', text: decodeXmlEntities(trimmedText), isHeading, headingLevel });
            }
          }
          currentParagraphText = '';
          isHeading = false;
          headingLevel = 0;
        } else {
          inParagraph = true;
          currentParagraphText = '';
        }
      } else if (tagName === 'pStyle') {
        const valMatch = token.match(/w:val="Heading(\d+)"/);
        if (valMatch) {
          isHeading = true;
          headingLevel = parseInt(valMatch[1], 10);
        }
      } else if (tagName === 't') {
        inText = !isClose;
      }
    } else if (inText) {
      if (inCell) currentCellText += token;
      else if (inParagraph) currentParagraphText += token;
    }
  }

  return elements;
}

// ─── Section-heading -> { section_code, section_name } ────────────────────
// Matches CSI MasterFormat-style codes, e.g. "09 22 16 — Non-Structural Metal Framing"

const SECTION_HEADING_RE = /^(\d{2}\s\d{2}\s\d{2})\s*[—–-]\s*(.+)$/;

function parseSectionHeading(text: string): { code: string; name: string } | null {
  const match = text.match(SECTION_HEADING_RE);
  if (!match) return null;
  return { code: match[1].trim(), name: match[2].trim() };
}

// ─── Record extraction ─────────────────────────────────────────────────────

interface QuestionRecord {
  section_code: string;
  section_name: string;
  topic: string;
  question: string;
  display_order: number;
}

function extractRecords(elements: DocxElement[]): QuestionRecord[] {
  const records: QuestionRecord[] = [];
  let currentSection: { code: string; name: string } | null = null;
  let order = 0;

  for (const el of elements) {
    if (el.type === 'paragraph' && el.isHeading) {
      currentSection = parseSectionHeading(el.text);
      continue;
    }

    if (el.type === 'table') {
      if (!currentSection) {
        console.warn(`WARNING: Skipping table with no preceding section heading (first row: ${JSON.stringify(el.rows[0])})`);
        continue;
      }

      for (const row of el.rows) {
        const topic = (row[0] ?? '').trim();
        const question = (row[1] ?? '').trim();
        if (!topic && !question) continue;

        order += 1;
        records.push({
          section_code: currentSection.code,
          section_name: currentSection.name,
          topic,
          question,
          display_order: order,
        });
      }
    }
  }

  return records;
}

// ─── Supabase client ──────────────────────────────────────────────────────

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('ERROR: Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

function chunk<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
  return chunks;
}

function dedupeKey(r: { section_code: string; topic: string; question: string }): string {
  return `${r.section_code}␟${r.topic}␟${r.question}`;
}

async function fetchExistingKeys(): Promise<Set<string>> {
  const pageSize = 1000;
  let from = 0;
  const keys = new Set<string>();

  for (;;) {
    const { data, error } = await supabase
      .from(TABLE)
      .select('section_code, topic, question')
      .range(from, from + pageSize - 1);

    if (error) {
      console.error(`ERROR: Failed to fetch existing ${TABLE} rows: ${error.message}`);
      process.exit(1);
    }
    if (!data || data.length === 0) break;

    for (const row of data as { section_code: string; topic: string; question: string }[]) {
      keys.add(dedupeKey(row));
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return keys;
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function run() {
  const docxPath = getDocxPath();
  console.log(`Reading DOCX file: ${docxPath}`);
  if (!fs.existsSync(docxPath)) {
    console.error(`ERROR: DOCX file not found at path: ${docxPath}`);
    process.exit(1);
  }

  const fileBuffer = fs.readFileSync(docxPath);
  const files = unzipBuffer(fileBuffer);
  const documentFile = files.find((f) => f.name === 'word/document.xml');
  if (!documentFile) {
    console.error('ERROR: word/document.xml not found inside the DOCX archive.');
    process.exit(1);
  }

  const elements = parseDocxXml(documentFile.data.toString('utf8'));
  const parsed = extractRecords(elements);
  const sectionCount = new Set(parsed.map((r) => r.section_code)).size;
  console.log(`Parsed ${parsed.length} question rows across ${sectionCount} sections.`);

  console.log(`Fetching existing rows from ${TABLE} to skip duplicates...`);
  const existingKeys = await fetchExistingKeys();
  console.log(`${TABLE} already has ${existingKeys.size} rows.`);

  const seenInFile = new Set<string>();
  let duplicatesInFile = 0;
  let duplicatesAlreadyInDb = 0;

  const toInsert = parsed.filter((r) => {
    const key = dedupeKey(r);
    if (existingKeys.has(key)) {
      duplicatesAlreadyInDb++;
      return false;
    }
    if (seenInFile.has(key)) {
      duplicatesInFile++;
      return false;
    }
    seenInFile.add(key);
    return true;
  });

  console.log(
    `${toInsert.length} new records to insert ` +
    `(${duplicatesAlreadyInDb} already in ${TABLE}, ${duplicatesInFile} duplicates within the document skipped).`
  );

  if (toInsert.length === 0) {
    console.log('Nothing new to insert. Done.');
    return;
  }

  const batches = chunk(toInsert, CHUNK_SIZE);
  let inserted = 0;
  let failed = 0;

  console.log(`Uploading in ${batches.length} batch(es) of up to ${CHUNK_SIZE}...`);
  for (let i = 0; i < batches.length; i++) {
    const { error } = await supabase.from(TABLE).insert(batches[i]);
    if (error) {
      console.error(`  Batch ${i + 1}/${batches.length} FAILED: ${error.message}`);
      failed += batches[i].length;
    } else {
      inserted += batches[i].length;
      console.log(`  Batch ${i + 1}/${batches.length} OK (${inserted} total)`);
    }
  }

  console.log('\n── Import Results ───────────────────────────────────');
  console.log(`  Total inserted : ${inserted}`);
  console.log(`  Failed         : ${failed}`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
