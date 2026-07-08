import { createClient, SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;

// Lazy, cached init — see src/lib/supabase/server.ts for why this isn't a
// top-level throw (avoids crashing every importer at module load time).
function getSupabase(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      'Missing Supabase environment variables: ' +
        [
          !supabaseUrl && 'NEXT_PUBLIC_SUPABASE_URL',
          !supabaseAnonKey && 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
        ]
          .filter(Boolean)
          .join(', '),
    );
  }

  cachedClient = createClient(supabaseUrl, supabaseAnonKey);
  return cachedClient;
}

export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop, receiver) {
    return Reflect.get(getSupabase(), prop, receiver);
  },
});
