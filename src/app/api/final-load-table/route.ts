import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/auth/api-helpers';
import { successResponse, errorResponse } from '@/lib/api/response';
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { supabaseAdmin } from '@/lib/supabase/server';

function getExcelPath(): string {
  // 1. Environment variable override (if configured)
  if (process.env.EXCEL_PATH) {
    return process.env.EXCEL_PATH;
  }

  // 2. Look in project's public folder (highly recommended for production deployments)
  const projectPublicPath = path.join(process.cwd(), 'public', 'Final load table.xlsx');
  if (fs.existsSync(projectPublicPath)) {
    return projectPublicPath;
  }

  // 3. Look in a documents folder at the project root
  const projectDocsPath = path.join(process.cwd(), 'documents', 'Final load table.xlsx');
  if (fs.existsSync(projectDocsPath)) {
    return projectDocsPath;
  }

  // 4. Default fallback to local development path
  return 'c:\\Users\\navad\\Planckoff\\PlanckOff Software - Documents\\Drywall\\Final load table.xlsx';
}

interface ExcelColumn {
  id: string;
  parentHeader: string;
  subheader: string;
}

interface ParsedSheet {
  columns: ExcelColumn[];
  headers: { label: string; colspan: number }[];
  subheaders: string[];
  rows: Record<string, any>[];
}

function parseWorksheet(worksheet: XLSX.WorkSheet): ParsedSheet {
  const grid: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: null });
  
  if (grid.length < 3) {
    const numCols = grid[0] ? grid[0].length : 0;
    const columns: ExcelColumn[] = [];
    for (let c = 0; c < numCols; c++) {
      columns.push({
        id: `col_${c}`,
        parentHeader: '',
        subheader: `Col ${c + 1}`,
      });
    }
    const rows = grid.map((r) => {
      const rowObj: Record<string, any> = {};
      for (let c = 0; c < numCols; c++) {
        rowObj[`col_${c}`] = r[c];
      }
      return rowObj;
    });
    return { 
      columns, 
      headers: [{ label: 'Sheet Data', colspan: numCols }], 
      subheaders: columns.map(col => col.subheader), 
      rows 
    };
  }

  const row0 = grid[0];
  const row1 = grid[1];
  const row2 = grid[2];

  // 1. Build headers with colspans (ignoring __EMPTY placeholders and matching merged cells)
  const headers: { label: string; colspan: number }[] = [];
  let currentLabel = '';
  let currentSpan = 0;

  for (let c = 0; c < row0.length; c++) {
    const cellVal = row0[c];
    if (cellVal !== null && cellVal !== undefined && String(cellVal).trim() !== '') {
      if (currentSpan > 0) {
        headers.push({ label: currentLabel, colspan: currentSpan });
      }
      currentLabel = String(cellVal).replace(/\r?\n/g, ' ').trim();
      currentSpan = 1;
    } else {
      if (currentSpan > 0) {
        currentSpan++;
      } else {
        currentLabel = '';
        currentSpan = 1;
      }
    }
  }
  if (currentSpan > 0) {
    headers.push({ label: currentLabel, colspan: currentSpan });
  }

  // 2. Build subheaders from row1 and row2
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

  // 3. Map subheaders to column definitions with parent headers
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
    
    return {
      id: `col_${idx}`,
      parentHeader: parentHeaderLabel,
      subheader: sub,
    };
  });

  // 4. Map data rows (starting at index 3 of the sheet)
  const dataRows = grid.slice(3).map((gridRow) => {
    const rowObj: Record<string, any> = {};
    for (let c = 0; c < numCols; c++) {
      rowObj[`col_${c}`] = gridRow[c] !== undefined ? gridRow[c] : null;
    }
    return rowObj;
  });

  return {
    columns,
    headers,
    subheaders,
    rows: dataRows,
  };
}

export const GET = withAuth(async (request: NextRequest) => {
  try {
    const excelPath = getExcelPath();
    if (!fs.existsSync(excelPath)) {
      return errorResponse(`Excel file not found at path: ${excelPath}`, 404);
    }

    const fileBuffer = fs.readFileSync(excelPath);
    const workbook = XLSX.read(fileBuffer, { type: 'buffer' });

    const sheetsData: Record<string, ParsedSheet> = {};
    for (const sheetName of workbook.SheetNames) {
      const worksheet = workbook.Sheets[sheetName];
      sheetsData[sheetName] = parseWorksheet(worksheet);
    }

    // Try to fetch existing synced data from Supabase to show sync status
    let syncedData: any[] = [];
    let syncedDataCount = 0;
    try {
      const { data: dbRows, error } = await supabaseAdmin
        .from('final_load_table')
        .select('*');
      if (!error && dbRows) {
        const dataRows = dbRows.filter((d: any) => !d.row_data.is_config);
        syncedData = dataRows.map((d: any) => d.row_data);
        syncedDataCount = dataRows.length;
      }
    } catch (e) {
      // Table might not exist yet, which is fine
    }

    return successResponse({
      sheetNames: workbook.SheetNames,
      sheets: sheetsData,
      filePath: excelPath,
      syncedData,
      syncedDataCount,
    });
  } catch (error: any) {
    console.error('Error reading excel file:', error);
    return errorResponse(error.message || 'Failed to read excel file', 500);
  }
});

export const POST = withAuth(async (request: NextRequest) => {
  try {
    const body = await request.json().catch(() => null);
    if (!body || !body.rows || !Array.isArray(body.rows) || !body.columns) {
      return errorResponse('Invalid payload. Expected { rows: any[], columns: any[], headers: any[], subheaders: any[] }', 400);
    }

    const rows = body.rows;
    const columns = body.columns;
    const headers = body.headers || [];
    const subheaders = body.subheaders || [];

    // Map config row to save layout metadata
    const configRow = {
      row_data: {
        is_config: true,
        columns,
        headers,
        subheaders,
      }
    };

    // Map flat rows and prepend config row
    const dbRows = [
      configRow,
      ...rows.map((r: any) => ({
        row_data: r,
      }))
    ];

    // Clean up existing records first to avoid duplicates
    const { error: deleteError } = await supabaseAdmin
      .from('final_load_table')
      .delete()
      .not('id', 'is', null); // Delete all rows

    if (deleteError && deleteError.code !== '42P01') { // 42P01 is table not found
      return errorResponse(`Failed to clear existing data: ${deleteError.message}`, 500);
    }

    // Insert new rows
    const { error: insertError } = await supabaseAdmin
      .from('final_load_table')
      .insert(dbRows);

    if (insertError) {
      if (insertError.code === '42P01') {
        return errorResponse(
          'Database table "final_load_table" does not exist. Please create it first in the Supabase SQL editor.',
          400
        );
      }
      return errorResponse(`Failed to sync data: ${insertError.message}`, 500);
    }

    return successResponse({
      success: true,
      message: `Successfully synced ${rows.length} rows to Supabase.`,
      count: rows.length,
    });
  } catch (error: any) {
    console.error('Error syncing to Supabase:', error);
    return errorResponse(error.message || 'Failed to sync to Supabase', 500);
  }
});
