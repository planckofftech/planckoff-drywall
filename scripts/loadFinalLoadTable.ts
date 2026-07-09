/**
 * loadFinalLoadTable.ts
 * Reads the local "Final load table.xlsx" (same file/resolution order used by
 * getExcelPath() in src/app/api/final-load-table/route.ts) and syncs its
 * single sheet into Supabase public.final_load_table — the same operation
 * the "Sync to Supabase" button on the Final Load Table tab performs.
 *
 * Run: npx tsx scripts/loadFinalLoadTable.ts
 *
 * Requires env vars: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 * (loaded from .env.local if present, falling back to .env)
 */

import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve('.env.local') });
dotenv.config({ path: path.resolve('.env') });

const TABLE = 'final_load_table';

// ─── Excel path resolution (mirrors getExcelPath() in the API route) ─────────

function getExcelPath(): string {
  if (process.env.EXCEL_PATH) return process.env.EXCEL_PATH;

  const projectPublicPath = path.join(process.cwd(), 'public', 'Final load table.xlsx');
  if (fs.existsSync(projectPublicPath)) return projectPublicPath;

  const projectDocsPath = path.join(process.cwd(), 'documents', 'Final load table.xlsx');
  if (fs.existsSync(projectDocsPath)) return projectDocsPath;

  return 'C:\\Users\\navad\\Planckoff\\PlanckOff Software - Documents\\Drywall\\Final load table.xlsx';
}

// ─── Sheet parsing (mirrors parseWorksheet() in the API route) ───────────────

interface ExcelColumn {
  id: string;
  parentHeader: string;
  subheader: string;
}

interface ParsedSheet {
  columns: ExcelColumn[];
  headers: { label: string; colspan: number }[];
  subheaders: string[];
  rows: Record<string, unknown>[];
}

function parseWorksheet(worksheet: XLSX.WorkSheet): ParsedSheet {
  const grid: unknown[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: null });

  if (grid.length < 3) {
    const numCols = grid[0] ? grid[0].length : 0;
    const columns: ExcelColumn[] = [];
    for (let c = 0; c < numCols; c++) {
      columns.push({ id: `col_${c}`, parentHeader: '', subheader: `Col ${c + 1}` });
    }
    const rows = grid.map((r) => {
      const rowObj: Record<string, unknown> = {};
      for (let c = 0; c < numCols; c++) rowObj[`col_${c}`] = r[c];
      return rowObj;
    });
    return {
      columns,
      headers: [{ label: 'Sheet Data', colspan: numCols }],
      subheaders: columns.map((col) => col.subheader),
      rows,
    };
  }

  const row0 = grid[0] as unknown[];
  const row1 = grid[1] as unknown[];
  const row2 = grid[2] as unknown[];

  const headers: { label: string; colspan: number }[] = [];
  let currentLabel = '';
  let currentSpan = 0;

  for (let c = 0; c < row0.length; c++) {
    const cellVal = row0[c];
    if (cellVal !== null && cellVal !== undefined && String(cellVal).trim() !== '') {
      if (currentSpan > 0) headers.push({ label: currentLabel, colspan: currentSpan });
      currentLabel = String(cellVal).replace(/\r?\n/g, ' ').trim();
      currentSpan = 1;
    } else if (currentSpan > 0) {
      currentSpan++;
    } else {
      currentLabel = '';
      currentSpan = 1;
    }
  }
  if (currentSpan > 0) headers.push({ label: currentLabel, colspan: currentSpan });

  const subheaders: string[] = [];
  const numCols = Math.max(row0.length, row1.length, row2.length);

  for (let c = 0; c < numCols; c++) {
    const r1Val = row1[c];
    const r2Val = row2[c];
    if (r1Val !== null && r1Val !== undefined && String(r1Val).trim() !== '') {
      subheaders.push(String(r1Val).replace(/\r?\n/g, ' ').trim());
    } else if (r2Val !== null && r2Val !== undefined && String(r2Val).trim() !== '') {
      subheaders.push(String(r2Val).replace(/\r?\n/g, ' ').trim());
    } else {
      subheaders.push('');
    }
  }

  let currentParentIdx = 0;
  let spanLeft = 0;
  const columns: ExcelColumn[] = subheaders.map((sub, idx) => {
    if (spanLeft === 0) {
      const parentHeader = headers[currentParentIdx];
      if (parentHeader) {
        spanLeft = parentHeader.colspan;
        currentParentIdx++;
      }
    }
    const parentHeaderLabel = headers[currentParentIdx - 1]?.label || '';
    if (spanLeft > 0) spanLeft--;
    return { id: `col_${idx}`, parentHeader: parentHeaderLabel, subheader: sub };
  });

  const dataRows = grid.slice(3).map((gridRow) => {
    const row = gridRow as unknown[];
    const rowObj: Record<string, unknown> = {};
    for (let c = 0; c < numCols; c++) rowObj[`col_${c}`] = row[c] !== undefined ? row[c] : null;
    return rowObj;
  });

  return { columns, headers, subheaders, rows: dataRows };
}

// ─── Supabase client ──────────────────────────────────────────────────────────

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('ERROR: Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

// ─── Main ─────────────────────────────────────────────────────────────────────

async function run() {
  const excelPath = getExcelPath();
  console.log(`Reading Excel file: ${excelPath}`);
  if (!fs.existsSync(excelPath)) {
    console.error(`ERROR: Excel file not found at path: ${excelPath}`);
    process.exit(1);
  }

  const fileBuffer = fs.readFileSync(excelPath);
  const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  console.log(`Using sheet: "${sheetName}" (workbook has: ${workbook.SheetNames.join(', ')})`);

  const parsed = parseWorksheet(workbook.Sheets[sheetName]);
  console.log(`Parsed ${parsed.rows.length} data rows, ${parsed.columns.length} columns.`);

  const configRow = {
    row_data: {
      is_config: true,
      columns: parsed.columns,
      headers: parsed.headers,
      subheaders: parsed.subheaders,
    },
  };
  const dbRows = [configRow, ...parsed.rows.map((r) => ({ row_data: r }))];

  console.log(`Clearing existing config/data rows from ${TABLE} (keeping any { fileUrl } pointer row)...`);
  const { error: deleteError } = await supabase.from(TABLE).delete().is('row_data->fileUrl', null);
  if (deleteError && deleteError.code !== '42P01') {
    console.error(`ERROR: Failed to clear existing rows: ${deleteError.message}`);
    process.exit(1);
  }

  console.log(`Inserting ${dbRows.length} rows (1 config + ${parsed.rows.length} data)...`);
  const { error: insertError } = await supabase.from(TABLE).insert(dbRows);
  if (insertError) {
    console.error(`ERROR: Failed to insert rows: ${insertError.message}`);
    process.exit(1);
  }

  console.log(`\nDone. Synced ${parsed.rows.length} rows from "${sheetName}" into ${TABLE}.`);
}

run().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
