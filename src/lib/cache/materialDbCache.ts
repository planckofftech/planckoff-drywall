import { getAllMaterials } from "@/lib/db/materials";
import { MaterialDefinition } from "@/types";

interface MaterialDbCacheEnvelope {
  cachedAt: number;
  data: MaterialDefinition[];
}

let memoryCache: MaterialDbCacheEnvelope | null = null;
const MEMORY_CACHE_TTL_MS = 3600 * 1000; // 1 hour

const fetchFromSupabase = async (): Promise<MaterialDefinition[]> => {
  const { data, error } = await getAllMaterials();
  if (error) {
    throw new Error(
      `Failed to fetch material database from Supabase: ${error.message}`,
    );
  }
  return data ?? [];
};

const buildCacheEnvelope = (data: MaterialDefinition[]): MaterialDbCacheEnvelope => ({
  cachedAt: Date.now(),
  data,
});

const setMemoryCache = (envelope: MaterialDbCacheEnvelope) => {
  memoryCache = envelope;
};

/**
 * Invalidate the in-memory material database cache.
 * Call this after any create / update / delete operation on materials.
 */
export const invalidateMaterialDbCache = async (): Promise<void> => {
  memoryCache = null;
};

/**
 * Refresh the cache from Supabase after a write so subsequent reads stay warm.
 */
export const refreshMaterialDbCache = async (): Promise<MaterialDefinition[]> => {
  const data = await fetchFromSupabase();
  setMemoryCache(buildCacheEnvelope(data));
  return data;
};

/**
 * Write-through helper when the caller already has the full dataset.
 */
export const primeMaterialDbCache = async (
  data: MaterialDefinition[],
): Promise<void> => {
  setMemoryCache(buildCacheEnvelope(data));
};

/**
 * Get material database with a 1-hour in-memory cache.
 * Source of truth is Supabase spec_database.
 */
export const getMaterialDatabase = async (): Promise<MaterialDefinition[]> => {
  const now = Date.now();
  if (memoryCache && now - memoryCache.cachedAt < MEMORY_CACHE_TTL_MS) {
    console.log("[materialDbCache] In-memory HIT");
    return memoryCache.data;
  }

  console.log("[materialDbCache] In-memory MISS — fetching from Supabase");
  const data = await fetchFromSupabase();
  setMemoryCache(buildCacheEnvelope(data));
  return data;
};
