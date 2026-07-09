import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/auth/api-helpers';
import { successResponse, errorResponse } from '@/lib/api/response';
import { supabaseAdmin } from '@/lib/supabase/server';
import zlib from 'zlib';

// Source document, uploaded once to Supabase Storage (public bucket).
const DOCX_STORAGE_URL =
  'https://ckfddtjfstwtczhatyme.supabase.co/storage/v1/object/public/Specification%20Question/Specification%20Question%20Bank.docx';

const TABLE = 'spec_question_bank';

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

interface QuestionBankRow {
  section_code: string;
  section_name: string;
  topic: string;
  question: string;
  display_order: number;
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

async function fetchDocxElements(): Promise<DocxElement[]> {
  const res = await fetch(DOCX_STORAGE_URL);
  if (!res.ok) {
    throw new Error(`Failed to download DOCX from Storage (status ${res.status})`);
  }

  const arrayBuffer = await res.arrayBuffer();
  const files = unzipBuffer(Buffer.from(arrayBuffer));
  const documentFile = files.find((f) => f.name === 'word/document.xml');
  if (!documentFile) {
    throw new Error('word/document.xml not found inside the DOCX archive');
  }

  return parseDocxXml(documentFile.data.toString('utf8'));
}

// ─── Section-heading <-> { section_code, section_name } ───────────────────
// Matches CSI MasterFormat-style codes, e.g. "09 22 16 — Non-Structural Metal Framing"

const SECTION_HEADING_RE = /^(\d{2}\s\d{2}\s\d{2})\s*[—–-]\s*(.+)$/;

function parseSectionHeading(text: string): { code: string; name: string } {
  const match = text.match(SECTION_HEADING_RE);
  if (!match) return { code: text, name: text };
  return { code: match[1].trim(), name: match[2].trim() };
}

// ─── Reconstruct heading + table elements from saved DB rows ──────────────
// Rows are expected pre-ordered by display_order, which keeps rows for the
// same section contiguous and sections in original document order.

function buildElementsFromRows(rows: QuestionBankRow[]): DocxElement[] {
  const sectionOrder: string[] = [];
  const bySection = new Map<string, { name: string; rows: QuestionBankRow[] }>();

  for (const row of rows) {
    const existing = bySection.get(row.section_code);
    if (existing) {
      existing.rows.push(row);
    } else {
      bySection.set(row.section_code, { name: row.section_name, rows: [row] });
      sectionOrder.push(row.section_code);
    }
  }

  const elements: DocxElement[] = [];
  for (const code of sectionOrder) {
    const section = bySection.get(code);
    if (!section) continue;
    elements.push({
      type: 'paragraph',
      text: `${code} — ${section.name}`,
      isHeading: true,
      headingLevel: 1,
    });
    elements.push({
      type: 'table',
      headers: ['Topic', 'Pin-point Question'],
      rows: section.rows.map((r) => [r.topic, r.question]),
    });
  }
  return elements;
}

// ─── Elements (from an edited document) -> flat DB rows ───────────────────

function isDocxElement(value: unknown): value is DocxElement {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.type === 'paragraph') return typeof v.text === 'string';
  if (v.type === 'table') return Array.isArray(v.headers) && Array.isArray(v.rows);
  return false;
}

function extractRowsFromElements(elements: DocxElement[]): QuestionBankRow[] {
  const records: QuestionBankRow[] = [];
  let currentSection: { code: string; name: string } | null = null;
  let order = 0;

  for (const el of elements) {
    if (el.type === 'paragraph') {
      if (el.isHeading) {
        currentSection = parseSectionHeading(el.text);
      }
      continue;
    }

    if (!currentSection) continue;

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

  return records;
}

// ─── GET ────────────────────────────────────────────────────────────────────
// Default: serve the last-saved version from spec_question_bank, so edits
// made via POST persist across reloads. Pass ?source=docx to bypass the
// saved data and re-parse the original DOCX from Storage (used by "Reset
// Original" in the UI).

export const GET = withAuth(async (request: NextRequest) => {
  try {
    const url = new URL(request.url);
    const forceOriginal = url.searchParams.get('source') === 'docx';
    console.log('[specification-questions] GET forceOriginal:', forceOriginal);

    if (!forceOriginal) {
      const { data, error, count } = await supabaseAdmin
        .from(TABLE)
        .select('section_code, section_name, topic, question, display_order', { count: 'exact' })
        .order('display_order', { ascending: true });

      if (error) {
        console.error('[specification-questions] spec_question_bank query error:', error);
        return errorResponse(`Failed to load ${TABLE}: ${error.message}`, 500);
      }

      console.log('[specification-questions] spec_question_bank row count:', count ?? data?.length ?? 0);

      if (data && data.length > 0) {
        return successResponse({
          filePath: `public.${TABLE}`,
          elements: buildElementsFromRows(data as QuestionBankRow[]),
        });
      }
    }

    console.log('[specification-questions] Fetching DOCX from Storage:', DOCX_STORAGE_URL);
    const elements = await fetchDocxElements();
    console.log('[specification-questions] Parsed elements from DOCX:', elements.length);

    return successResponse({
      filePath: DOCX_STORAGE_URL,
      elements,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load specification questions';
    console.error('[specification-questions] Unexpected error:', error);
    return errorResponse(message, 500);
  }
});

// ─── POST ───────────────────────────────────────────────────────────────────
// Persists the full edited document: flattens { elements } back into
// section_code/topic/question rows and replaces the table contents.

export const POST = withAuth(async (request: NextRequest) => {
  try {
    const body = (await request.json().catch(() => null)) as { elements?: unknown } | null;
    if (!body || !Array.isArray(body.elements)) {
      return errorResponse('Invalid payload. Expected { elements: DocxElement[] }', 400);
    }

    const elements = body.elements.filter(isDocxElement);
    const records = extractRowsFromElements(elements);
    console.log('[specification-questions] POST saving records:', records.length);

    const { error: deleteError } = await supabaseAdmin.from(TABLE).delete().not('id', 'is', null);
    if (deleteError) {
      console.error('[specification-questions] Delete error:', deleteError);
      return errorResponse(`Failed to clear existing data: ${deleteError.message}`, 500);
    }

    if (records.length > 0) {
      const { error: insertError } = await supabaseAdmin.from(TABLE).insert(records);
      if (insertError) {
        console.error('[specification-questions] Insert error:', insertError);
        return errorResponse(`Failed to save data: ${insertError.message}`, 500);
      }
    }

    return successResponse({
      success: true,
      message: `Successfully saved ${records.length} records to Supabase.`,
      count: records.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save specification questions';
    console.error('[specification-questions] Unexpected error saving:', error);
    return errorResponse(message, 500);
  }
});
