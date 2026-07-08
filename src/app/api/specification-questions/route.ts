import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/auth/api-helpers';
import { successResponse, errorResponse } from '@/lib/api/response';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

function getDocxPath(): string {
  // 1. Environment variable override (if configured)
  if (process.env.DOCX_PATH) {
    return process.env.DOCX_PATH;
  }

  // 2. Look in project's public folder (highly recommended for production deployments)
  const projectPublicPath = path.join(process.cwd(), 'public', 'Specification Question Bank.docx');
  if (fs.existsSync(projectPublicPath)) {
    return projectPublicPath;
  }

  // 3. Look in a documents folder at the project root
  const projectDocsPath = path.join(process.cwd(), 'documents', 'Specification Question Bank.docx');
  if (fs.existsSync(projectDocsPath)) {
    return projectDocsPath;
  }

  // 4. Default fallback to local development path
  return 'c:\\Users\\navad\\Planckoff\\PlanckOff Software - Documents\\Drywall\\Specification Question Bank.docx';
}

interface DocxParagraph {
  type: 'paragraph';
  text: string;
  isHeading?: boolean;
  headingLevel?: number;
}

interface DocxTable {
  type: 'table';
  headers: string[];
  rows: string[][];
}

type DocxElement = DocxParagraph | DocxTable;

function unzipBuffer(buffer: Buffer) {
  const files: { name: string; data: Buffer }[] = [];
  let offset = 0;

  while (offset < buffer.length - 30) {
    const signature = buffer.readUInt32LE(offset);
    if (signature !== 0x04034b50) {
      break;
    }

    const compression = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const fileNameLength = buffer.readUInt16LE(offset + 26);
    const extraFieldLength = buffer.readUInt16LE(offset + 28);

    const fileName = buffer.toString('utf8', offset + 30, offset + 30 + fileNameLength);
    const dataOffset = offset + 30 + fileNameLength + extraFieldLength;
    
    if (dataOffset + compressedSize > buffer.length) {
      break;
    }

    const rawData = buffer.slice(dataOffset, dataOffset + compressedSize);

    let fileData: Buffer;
    if (compression === 8) {
      try {
        fileData = zlib.inflateRawSync(rawData);
      } catch (e) {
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

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    
    if (token.startsWith('<')) {
      const tagNameMatch = token.match(/<\/?\w+:([^\s>\/]+)/);
      const tagName = tagNameMatch ? tagNameMatch[1] : '';
      const isClose = token.startsWith('</');
      
      if (tagName === 'tbl') {
        if (isClose) {
          inTable = false;
          if (tableRows.length > 0) {
            elements.push({
              type: 'table',
              headers: tableRows[0],
              rows: tableRows.slice(1)
            });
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
              elements.push({
                type: 'paragraph',
                text: decodeXmlEntities(trimmedText),
                isHeading,
                headingLevel
              });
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
        if (isClose) {
          inText = false;
        } else {
          inText = true;
        }
      }
    } else {
      if (inText) {
        if (inCell) {
          currentCellText += token;
        } else if (inParagraph) {
          currentParagraphText += token;
        }
      }
    }
  }
  
  return elements;
}

export const GET = withAuth(async (request: NextRequest) => {
  try {
    const docxPath = getDocxPath();
    if (!fs.existsSync(docxPath)) {
      return errorResponse(`DOCX file not found at path: ${docxPath}`, 404);
    }

    const fileBuffer = fs.readFileSync(docxPath);
    const files = unzipBuffer(fileBuffer);
    const documentFile = files.find(f => f.name === 'word/document.xml');

    if (!documentFile) {
      return errorResponse('word/document.xml not found inside the DOCX archive', 400);
    }

    const xmlContent = documentFile.data.toString('utf8');
    const elements = parseDocxXml(xmlContent);

    return successResponse({
      filePath: docxPath,
      elements,
    });
  } catch (error: any) {
    console.error('Error reading DOCX file:', error);
    return errorResponse(error.message || 'Failed to read DOCX file', 500);
  }
});
