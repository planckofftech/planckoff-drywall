import { createClient, SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient | null = null;

// Builds (and caches) the admin client lazily, on first use, instead of at
// module import time. Route modules are `require()`d as part of handling a
// request, before the handler's own try/catch runs — a top-level throw here
// used to escape every route that imports this file as an unhandled 500
// (raw Next.js error page) instead of the route's own JSON error response.
// Deferring the check into a function means the throw happens inside the
// caller's try/catch, where it can be logged and turned into a clean 401/500.
function getSupabaseAdmin(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseServiceRoleKey) {
    throw new Error(
      "Missing Supabase server environment variables: " +
        [
          !supabaseUrl && "NEXT_PUBLIC_SUPABASE_URL",
          !supabaseServiceRoleKey && "SUPABASE_SERVICE_ROLE_KEY",
        ]
          .filter(Boolean)
          .join(", "),
    );
  }

  cachedClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return cachedClient;
}

// Server-side client with service role key - bypasses RLS.
// Proxy so every existing `supabaseAdmin.from(...)` call site keeps working
// unchanged, while the underlying client (and its env check) is only built
// the first time it's actually used.
export const supabaseAdmin: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop, receiver) {
    return Reflect.get(getSupabaseAdmin(), prop, receiver);
  },
});
