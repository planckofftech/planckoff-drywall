# Getting Started

> The root `README.md` is stale (left over from an AI Studio export). Use this doc instead.

## 1. Prerequisites

- Node.js (project uses Next.js 14 / React 18 / TypeScript 5.8 — see `package.json`)
- A Supabase project (Postgres) — this app has no other persistence layer
- An OpenRouter API key (see §3)

## 2. Install

```bash
npm install
```

## 3. Environment variables

Copy `.env.example` to `.env.local` and fill in:

| Variable | Required | Purpose |
|---|---|---|
| `OPENROUTER_API_KEY` | Yes | OpenRouter access (routes to Gemini under the hood) — used for PDF extraction (pipeline Step 1) and as a legacy fallback in finalize. Material matching (Step 2) does **not** use this; it's rule-based. |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase anon key (client-side, RLS-respecting) |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service role key — used server-side in `supabaseAdmin` (see `src/lib/supabase/server.ts`). **Never expose this to the client.** |
| `NEXT_PUBLIC_SITE_URL` | Production only | Deployed URL |
| `NEXT_PUBLIC_LOG_MATERIALS_QTY` | Optional, debug | Verbose console logging of per-assembly material quantity aggregation |
| `NEXT_PUBLIC_LOG_MATLAB_DEBUG` | Optional, debug | Verbose console logging of the Mat+Lab tab's raw vs. aggregated rows |

Both reference-data caches (`src/lib/cache/materialDbCache.ts` for `spec_database`, `src/lib/cache/matcherDbCache.ts` for `material_database`/`labour_database`/`assembly_bunch_database`) are plain in-memory caches scoped to the life of the server process (1h and 4h TTL respectively) — nothing to configure.

## 4. Database

Schema lives in `supabase/migrations/`. Apply migrations to your Supabase project in order (via the Supabase CLI or dashboard SQL editor) before running the app — the app has no in-memory fallback for a missing schema.

Core tables you'll touch most often: `projects`, `spec_database` (materials), `material_database` / `labour_database` / `assembly_bunch_database` (the three reference databases — see [GLOSSARY.md](GLOSSARY.md)), `pipeline_runs`, `assembly_extractions`, `material_matches`, `takeoff_outputs`, `final_outputs`, `team_members`, `roles`.

## 5. Run it

```bash
npm run dev     # http://localhost:3000
npm run build   # production build
npm run start   # run the production build
npm run lint    # next lint
```

## 6. Logging in

Auth is custom session cookies + bcrypt + RBAC (no third-party auth provider). You need a seeded `team_members` row with a role (`Administrator`, `Team Lead`, or `Estimator` — see `src/constants/roles.ts`) to log in. Ask a teammate for an invite, or seed one directly via the `team_members` table if you're setting up a fresh environment.

## 7. Exercising the main workflow

Once logged in as at least a Team Lead:

1. Create a project (`/dashboard`).
2. Open the project and use **Import Files** to run the pipeline: a spec PDF + an Excel takeoff go in, and the sequential pipeline (`extract` → `match` → `finalize`) produces assemblies with matched materials/labor. See [`.claude/rules/pipeline.md`](../../.claude/rules/pipeline.md) for the full flow.
3. Explore the resulting project tabs (Materials, Labor, Markups, Reports) — these all read from a single `useProjectData()`-computed `ProjectCosts` object (see [`.claude/rules/state-management.md`](../../.claude/rules/state-management.md) and [`.claude/rules/calculations.md`](../../.claude/rules/calculations.md)).

## 8. Where to go next

Read [ARCHITECTURE.md](ARCHITECTURE.md) next.
