/**
 * loadSpecDatabase.ts
 * Best-effort backfill of the legacy public.spec_database table from the
 * live public.material_database table.
 *
 * spec_database predates material_database and has no current Excel source
 * (its pricing-specific columns — manufacturer, mat_cost_code, per, width,
 * gauge, flange, productivity, hourly_rate — don't exist in any file on
 * disk). This script maps what material_database *does* have and leaves the
 * rest at their table defaults. material_database.code is not unique (one
 * row per size variant), so rows are deduped by code, keeping the first
 * active (non-deleted) row per code.
 *
 * ADDITIVE ONLY: existing spec_database rows are never touched or deleted.
 * Only codes that don't already exist in spec_database are inserted.
 *
 * Run: npx tsx scripts/loadSpecDatabase.ts
 *
 * Requires env vars: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 * (loaded from .env.local if present, falling back to .env)
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve('.env.local') });
dotenv.config({ path: path.resolve('.env') });

const SOURCE_TABLE = 'material_database';
const TARGET_TABLE = 'spec_database';
const CHUNK_SIZE = 200;

interface MaterialDatabaseRow {
  code: string;
  section: string | null;
  type: string | null;
  description: string | null;
  category: string | null;
  unit_price: number | null;
  wall_labour_code: string | null;
  ceiling_labour_code: string | null;
  bulkhead_labour_code: string | null;
  sizes_data: { containerUnit?: string }[] | null;
  deleted_at: string | null;
}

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

async function fetchExistingSpecCodes(): Promise<Set<string>> {
  const pageSize = 1000;
  let from = 0;
  const codes = new Set<string>();

  for (;;) {
    const { data, error } = await supabase
      .from(TARGET_TABLE)
      .select('code')
      .range(from, from + pageSize - 1);

    if (error) {
      console.error(`ERROR: Failed to fetch existing ${TARGET_TABLE} codes: ${error.message}`);
      process.exit(1);
    }
    if (!data || data.length === 0) break;

    for (const row of data as { code: string }[]) codes.add(row.code);
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return codes;
}

async function fetchAllMaterials(): Promise<MaterialDatabaseRow[]> {
  const pageSize = 1000;
  let from = 0;
  const all: MaterialDatabaseRow[] = [];

  for (;;) {
    const { data, error } = await supabase
      .from(SOURCE_TABLE)
      .select('code, section, type, description, category, unit_price, wall_labour_code, ceiling_labour_code, bulkhead_labour_code, sizes_data, deleted_at')
      .is('deleted_at', null)
      .order('code', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) {
      console.error(`ERROR: Failed to fetch ${SOURCE_TABLE}: ${error.message}`);
      process.exit(1);
    }
    if (!data || data.length === 0) break;

    all.push(...(data as MaterialDatabaseRow[]));
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

async function run() {
  console.log(`Fetching existing codes from ${TARGET_TABLE}...`);
  const existingCodes = await fetchExistingSpecCodes();
  console.log(`${TARGET_TABLE} already has ${existingCodes.size} codes — these rows will not be touched.`);

  console.log(`Fetching active rows from ${SOURCE_TABLE}...`);
  const materials = await fetchAllMaterials();
  console.log(`Fetched ${materials.length} rows.`);

  const seenCodes = new Set<string>();
  let duplicatesSkipped = 0;
  let alreadyPresentSkipped = 0;
  const today = new Date().toISOString().slice(0, 10);

  const rows = materials
    .filter((m) => {
      if (!m.code) return false;
      if (existingCodes.has(m.code)) {
        alreadyPresentSkipped++;
        return false;
      }
      if (seenCodes.has(m.code)) {
        duplicatesSkipped++;
        return false;
      }
      seenCodes.add(m.code);
      return true;
    })
    .map((m) => {
      const containerUnit = m.sizes_data?.[0]?.containerUnit?.trim();
      const laborCostCode = m.wall_labour_code || m.ceiling_labour_code || m.bulkhead_labour_code || '';

      return {
        code: m.code,
        section: m.section || '00 00 00',
        mat_cost_code: 'GEN',
        labor_cost_code: laborCostCode,
        type: m.type || 'Material',
        manufacturer: 'Generic',
        description: m.description || '',
        mat_cost: m.unit_price ?? 0,
        per: containerUnit ? `1 ${containerUnit.toUpperCase()}` : '1 EA',
        price_updated: today,
        category: m.category || 'Other',
      };
    });

  console.log(
    `Mapped ${rows.length} new rows to insert ` +
    `(${alreadyPresentSkipped} already in ${TARGET_TABLE}, ${duplicatesSkipped} duplicate codes within ${SOURCE_TABLE} skipped).`
  );

  if (rows.length === 0) {
    console.log('Nothing new to insert. Done.');
    return;
  }

  const batches = chunk(rows, CHUNK_SIZE);
  let inserted = 0;
  let failed = 0;

  console.log(`Uploading in ${batches.length} batches of ${CHUNK_SIZE}...`);
  for (let i = 0; i < batches.length; i++) {
    const { error } = await supabase.from(TARGET_TABLE).insert(batches[i]);
    if (error) {
      console.error(`  Batch ${i + 1}/${batches.length} FAILED: ${error.message}`);
      failed += batches[i].length;
    } else {
      inserted += batches[i].length;
      console.log(`  Batch ${i + 1}/${batches.length} OK (${inserted} total)`);
    }
  }

  console.log('\n── Load Results ─────────────────────────────────────');
  console.log(`  Inserted : ${inserted}`);
  console.log(`  Failed   : ${failed}`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
