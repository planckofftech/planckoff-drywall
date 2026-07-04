import { getAllMaterialRows } from '@/lib/db/materialDatabase';
import { getAllLabour } from '@/lib/db/labourDatabase';
import { getAllAssemblyBunches } from '@/lib/db/assemblyBunchDatabase';
import type { MaterialDatabaseRow, LabourDatabaseRow, AssemblyBunchBranch } from '@/types';

// Tables only change when an import script is manually run — 4 hour TTL is safe.
const MEMORY_CACHE_TTL_MS = 14400 * 1000;

interface CacheEnvelope<T> {
  cachedAt: number;
  data: T;
}

// ─── Material Database ────────────────────────────────────────────────────────

let matMemCache: CacheEnvelope<MaterialDatabaseRow[]> | null = null;

export async function getMatcherMaterials(): Promise<MaterialDatabaseRow[]> {
  const now = Date.now();
  if (matMemCache && now - matMemCache.cachedAt < MEMORY_CACHE_TTL_MS) {
    console.log('[matcherDbCache] material DB — memory HIT');
    return matMemCache.data;
  }

  console.log('[matcherDbCache] material DB — fetching from Supabase');
  const { data, error } = await getAllMaterialRows();
  if (error) throw new Error(`[matcherDbCache] material_database fetch failed: ${error.message}`);
  const rows = data ?? [];
  matMemCache = { cachedAt: now, data: rows };
  return rows;
}

export async function invalidateMatcherMaterials(): Promise<void> {
  matMemCache = null;
  console.log('[matcherDbCache] material DB cache invalidated');
}

// ─── Labour Database ──────────────────────────────────────────────────────────

let labMemCache: CacheEnvelope<LabourDatabaseRow[]> | null = null;

export async function getMatcherLabour(): Promise<LabourDatabaseRow[]> {
  const now = Date.now();
  if (labMemCache && now - labMemCache.cachedAt < MEMORY_CACHE_TTL_MS) {
    console.log('[matcherDbCache] labour DB — memory HIT');
    return labMemCache.data;
  }

  console.log('[matcherDbCache] labour DB — fetching from Supabase');
  const { data, error } = await getAllLabour();
  if (error) throw new Error(`[matcherDbCache] labour_database fetch failed: ${error.message}`);
  const rows = data ?? [];
  labMemCache = { cachedAt: now, data: rows };
  return rows;
}

export async function invalidateMatcherLabour(): Promise<void> {
  labMemCache = null;
  console.log('[matcherDbCache] labour DB cache invalidated');
}

// ─── Assembly Bunch Database ──────────────────────────────────────────────────

let bunchMemCache: CacheEnvelope<AssemblyBunchBranch[]> | null = null;

export async function getMatcherAssemblyBunches(): Promise<AssemblyBunchBranch[]> {
  const now = Date.now();
  if (bunchMemCache && now - bunchMemCache.cachedAt < MEMORY_CACHE_TTL_MS) {
    console.log('[matcherDbCache] assembly bunch DB — memory HIT');
    return bunchMemCache.data;
  }

  console.log('[matcherDbCache] assembly bunch DB — fetching from Supabase');
  const { data, error } = await getAllAssemblyBunches();
  if (error) throw new Error(`[matcherDbCache] assembly_bunch_database fetch failed: ${error.message}`);
  const branches = data ?? [];
  bunchMemCache = { cachedAt: now, data: branches };
  return branches;
}

export async function invalidateMatcherAssemblyBunches(): Promise<void> {
  bunchMemCache = null;
  console.log('[matcherDbCache] assembly bunch DB cache invalidated');
}
