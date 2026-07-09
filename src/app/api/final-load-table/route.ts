import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/auth/api-helpers';
import { successResponse, errorResponse } from '@/lib/api/response';
import { supabaseAdmin } from '@/lib/supabase/server';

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

// All data now lives in public.final_load_table.row_data (JSONB):
//   - one row shaped { is_config: true, columns, headers, subheaders } — layout metadata
//   - one row shaped { fileUrl } — legacy pointer to the original source file, unused for reads
//   - the rest — plain data rows keyed col_0, col_1, ...
// Reconstructed here into the single-sheet shape the frontend already expects.
const SHEET_NAME = 'Sheet1';

export const GET = withAuth(async (request: NextRequest) => {
  try {
    console.log('[final-load-table] Supabase URL:', process.env.NEXT_PUBLIC_SUPABASE_URL);
    console.log('[final-load-table] Querying table: final_load_table');

    const { data: dbRows, error, count } = await supabaseAdmin
      .from('final_load_table')
      .select('row_data', { count: 'exact' });

    if (error) {
      console.error('[final-load-table] Supabase query error:', error);
      return errorResponse(`Failed to load final_load_table: ${error.message}`, 500);
    }

    console.log('[final-load-table] Row count:', count ?? dbRows?.length ?? 0);

    const rowDataList = (dbRows ?? []).map((d: any) => d.row_data);
    const configRow = rowDataList.find((r: any) => r?.is_config);
    const dataRows = rowDataList.filter((r: any) => r && !r.is_config && !r.fileUrl);

    console.log('[final-load-table] config row found:', !!configRow, '| data rows:', dataRows.length);

    const sheet: ParsedSheet = {
      columns: configRow?.columns ?? [],
      headers: configRow?.headers ?? [],
      subheaders: configRow?.subheaders ?? [],
      rows: dataRows,
    };

    return successResponse({
      sheetNames: [SHEET_NAME],
      sheets: { [SHEET_NAME]: sheet },
      filePath: 'public.final_load_table',
      syncedData: dataRows,
      syncedDataCount: dataRows.length,
    });
  } catch (error: any) {
    console.error('[final-load-table] Unexpected error:', error);
    return errorResponse(error.message || 'Failed to load final load table', 500);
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

    console.log('[final-load-table] POST syncing rows:', rows.length);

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

    // Clean up existing config/data rows first to avoid duplicates, but keep
    // any legacy { fileUrl } pointer row intact rather than deleting it.
    const { error: deleteError } = await supabaseAdmin
      .from('final_load_table')
      .delete()
      .is('row_data->fileUrl', null);

    if (deleteError && deleteError.code !== '42P01') { // 42P01 is table not found
      console.error('[final-load-table] Delete error:', deleteError);
      return errorResponse(`Failed to clear existing data: ${deleteError.message}`, 500);
    }

    // Insert new rows
    const { error: insertError } = await supabaseAdmin
      .from('final_load_table')
      .insert(dbRows);

    if (insertError) {
      console.error('[final-load-table] Insert error:', insertError);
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
    console.error('[final-load-table] Error syncing to Supabase:', error);
    return errorResponse(error.message || 'Failed to sync to Supabase', 500);
  }
});
