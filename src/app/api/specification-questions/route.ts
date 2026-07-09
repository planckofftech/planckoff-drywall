import { NextRequest } from 'next/server';
import { withAuth } from '@/lib/auth/api-helpers';
import { successResponse, errorResponse } from '@/lib/api/response';
import { supabaseAdmin } from '@/lib/supabase/server';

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

const TABLE_HEADERS = ['Code', 'Section', 'Category', 'Type', 'Manufacturer', 'Description', 'Mat Cost', 'Per'];

// Specification content now lives in public.spec_database — rendered here as
// a single table element so the existing document-viewer UI (which expects
// { elements: DocxElement[] }) keeps working unchanged.
export const GET = withAuth(async (request: NextRequest) => {
  try {
    console.log('[specification-questions] Supabase URL:', process.env.NEXT_PUBLIC_SUPABASE_URL);
    console.log('[specification-questions] Querying table: spec_database');

    const { data, error, count } = await supabaseAdmin
      .from('spec_database')
      .select('code, section, category, type, manufacturer, description, mat_cost, per', { count: 'exact' })
      .order('category', { ascending: true })
      .order('code', { ascending: true });

    if (error) {
      console.error('[specification-questions] Supabase query error:', error);
      return errorResponse(`Failed to load spec_database: ${error.message}`, 500);
    }

    console.log('[specification-questions] Row count:', count ?? data?.length ?? 0);

    const rows = (data ?? []).map((r: any) => [
      r.code ?? '',
      r.section ?? '',
      r.category ?? '',
      r.type ?? '',
      r.manufacturer ?? '',
      r.description ?? '',
      r.mat_cost != null ? String(r.mat_cost) : '',
      r.per ?? '',
    ]);

    const elements: DocxElement[] = [
      { type: 'paragraph', text: 'Specification Database', isHeading: true, headingLevel: 1 },
      { type: 'table', headers: TABLE_HEADERS, rows },
    ];

    return successResponse({
      filePath: 'public.spec_database',
      elements,
    });
  } catch (error: any) {
    console.error('[specification-questions] Unexpected error:', error);
    return errorResponse(error.message || 'Failed to load specification questions', 500);
  }
});
