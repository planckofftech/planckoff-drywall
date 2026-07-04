# Architecture

> This doc describes the app as it actually is on `feat/new-architecture` right now, verified by reading the current source — not the target design in `.claude/rules/*.md`, which is occasionally ahead of or behind what's actually implemented. Where the two disagree, this doc says so explicitly.

## 1. What this app does

PlanckOff turns two inputs — a **wall/ceiling spec PDF** and an **Excel takeoff** (quantities per wall type/level/height) — into a priced, line-item drywall & framing estimate: assemblies with matched materials and labor, quantities, wastage, and markups (escalation, tax, burden, overhead, profit).

## 2. Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 14 (App Router) |
| Language | TypeScript, strict mode |
| UI | React 18, Tailwind CSS 3.4, `lucide-react` icons — plus a newer `shadcn`-based subset (`src/components/shadcn/`) used by the reference-database admin screens (see §6) |
| State | React Context (`AppContext`, `AuthContext`, `ProjectDataContext`, `PipelineContext`) + `useLocalStorage` — no Redux/Zustand |
| Database | Supabase (PostgreSQL) — the only persistence layer |
| Cache | In-memory only. `materialDbCache.ts` (1h TTL, `spec_database`) and `matcherDbCache.ts` (4h TTL, the three reference tables used by the matcher — see §6) each hold data in a module-level variable, cleared on server restart. |
| AI | Gemini, reached via OpenRouter (env var: `OPENROUTER_API_KEY`) — used **only** for PDF extraction (pipeline Step 1) and as a legacy fallback in finalize when no takeoff data is provided. **Not used for matching** (see §5). |
| Auth | Custom session cookies + bcrypt + RBAC (no third-party auth provider) |
| Reports/Export | jsPDF + jspdf-autotable, a web worker for export (`src/workers/reportExport.worker.ts`) |

## 3. Layered architecture

```
API Route (src/app/api/**/route.ts)
   ↓  auth (withAuth/withRoleAuth) + input validation + response formatting
Service Layer (src/services/**)
   ↓  orchestrates repositories, external AI calls, complex calculations
Repository Layer (src/lib/db/**)
   ↓  Supabase CRUD only, snake_case ↔ camelCase transformers
Supabase (Postgres)
```

Components never call Supabase or fetch business logic directly — they go through hooks/contexts, which call API routes. See [`.claude/rules/backend.md`](../../.claude/rules/backend.md) and [`.claude/rules/database.md`](../../.claude/rules/database.md) for the exact conventions. **One current exception**: the reference-database admin UI (`src/components/features/database/new/`) manages its own per-tab fetch/refresh state locally rather than going through `ProjectDataContext`/`useProjectData` — that pattern is project-scoped and doesn't apply to this project-independent admin area. See §6.

## 4. Client-side data flow

```
useCurrentUser()        →  AuthContext         →  user, teamMember, role
useMaterials()          →  AppContext          →  global spec_database material list (fetched once) — see §6 for how this differs from material_database
useProjectData(id)      →  ProjectDataContext  →  assemblies, materialCostingData, overrideMap, projectCosts, materialDb, labourDb
usePipeline()           →  PipelineContext     →  import-modal open state, run progress
```

`ProjectDataContext` is the single owner of project data. It fetches assembly/costing data + overrides, computes `projectCosts` via `aggregateProjectCosts()` **once**, and also fetches the full `material_database` and `labour_database` tables once per project-page mount (`materialDb` / `labourDb`) — these back the live assembly-resolution fallback described in §6, not the costing totals. Every tab (Materials, Labor, Markups, Reports) reads `projectCosts` from that same object — no tab re-aggregates from raw data. This is what keeps the Labor tab total and the Markups tab total from ever drifting apart. Full rules: [`.claude/rules/state-management.md`](../../.claude/rules/state-management.md).

## 5. The estimation pipeline

The pipeline is a **sequential 3-step flow** (plus an optional pre-flight step for the takeoff spreadsheet), driven client-side by `ImportFilesModal.tsx` and tracked via `PipelineContext`:

```
Step 0 (pre-flight): Excel takeoff → POST /api/parse-takeoff → takeoff_outputs
Step 1 (extract):    Spec PDF      → POST /api/extract       → assembly_extractions   (AI — reads wall/ceiling types off the PDF)
Step 2 (match):      —             → POST /api/match         → material_matches       (rule-based, CPU-only — no AI call at all)
Step 3 (finalize):   —             → POST /api/finalize      → final_outputs          (code merge with takeoff quantities; AI only as a legacy fallback if no takeoff was provided)
                                    → GET  /api/assembly-data → WallAssembly[]         (server-side mapping, served to the UI)
```

**Important corrections vs. the rule doc / older docs you may see referenced elsewhere:**
- The pipeline is only these three endpoints called in sequence — there is **no unified `/api/process-pipeline` route**.
- **Only Step 1 (extract) calls the AI**, via a prompt resolved from the `ai_prompts` table (`getResolvedAIPrompt(AI_PROMPT_KEYS.PDF_EXTRACTION)`). Step 2 (match) is 100% rule-based classification + lookup against the reference databases (§6) — the code comment literally says "Rule-based matching is CPU-only — no external API calls." Step 3 (finalize) is a deterministic code-merge of the match output with takeoff quantities in the normal path; it only calls the AI as a fallback when a project has no takeoff data at all.
- `runId` tracking via `pipeline_runs` is real and does drive per-step retry in the modal, but `/api/extract` currently treats `runId` as optional rather than rejecting requests without one — the "always reject a missing runId with 400" rule isn't fully enforced yet on that route.

Assembly mapping is server-side only, as documented: `/api/assembly-data` calls `mapFinalOutputToWallAssemblies()` and returns typed `WallAssembly[]` — the client never transforms raw DB rows. Full pipeline conventions: [`.claude/rules/pipeline.md`](../../.claude/rules/pipeline.md) (read step 2/3's actual behavior above as the current source of truth over that doc's AI-prompt-per-step framing).

## 6. Reference databases & live assembly resolution — the current "new architecture" work

This is the newest and most important piece to understand, and the one most likely to differ from what you'd expect. It's still evolving (see recent `WIP:` commits), so treat this section as the most authoritative but also the most likely to shift.

**Three reference tables** drive matching and costing now: `material_database`, `labour_database`, `assembly_bunch_database` — each with soft-delete (`deleted_at`) + a 30-day trash/restore window, managed through a dedicated admin UI at `/database` (`DatabasePage.tsx`, three tabs: Materials / Labour / Assembly Bunches, each with its own Trash sheet). Row-level edits (`ItemFormSheet`) go through the soft-delete path; **bulk Excel import** (`/api/database-import`, the primary way these tables actually get populated) does a **hard delete-then-insert** for anything it touches — it bypasses trash entirely, so an import can permanently destroy rows that a one-off edit would have protected. Mutating routes for all three tables require `Administrator` or `Team Lead` (Estimators can view, not edit).

**`assembly_bunch_database`** holds BOM templates ("bunches") per classified branch (e.g. `FR-WALL`, `DW-SGL-CLG`) — a fixed list of material line items, some with an exact material code, some with a placeholder code resolved dynamically against `material_database` by category/size at match time. This is what turns "this is a framed wall with double-layer drywall" (the AI's classification of a spec line) into a concrete parts list during Step 2.

**Labour uses a parent/child model** (migration `025_labour_parent_code.sql`): one `labour_database` row per parent labour code, holding a JSONB array of height-band "children" (`labour_bands`) — e.g. Standard/High/Very High rate variants of the same task. Materials reference the *parent* code (`wallLabourCode`/`ceilingLabourCode`/`bulkheadLabourCode`); the specific band is chosen dynamically based on wall height wherever height is known, which can be at match time or later at render time (see next paragraph) — so a height change can change which labour rate applies without re-running the pipeline.

**Assembly line items are not frozen in `final_output`.** The pipeline embeds a snapshot of the matched material/labour rows into the output JSON (`embeddedMatRow` / `embeddedLabRow`), but the *numbers* — quantities, unit costs, totals — are recomputed **live, on every render**, by `resolveAssemblyRow()` (`src/lib/utils/assemblyRowResolver.ts`) and `computeFormulaQuantitiesFromDb()` (`src/lib/utils/formulaEvaluator.ts`). The resolution precedence, per that file's own header comment, is:

1. `embeddedMatRow` / `embeddedLabRow` on the component (frozen at match time)
2. a live lookup in the project's `materialDb` / `labourDb` (fallback for older data without embeds)
3. user overrides on the component (height, waste factor, length, unit cost)

**Why this matters day to day**: editing a component's override, or the wall height, updates its total instantly in `ComponentsList.tsx` because the total was never a stored number — it's recomputed from formulas every time. If you're debugging "why did this number change without a pipeline re-run," look at `resolveAssemblyRow`/`computeFormulaQuantitiesFromDb`, not at `final_outputs` in the DB.

**Two materials tables coexist, on purpose (for now)**: `spec_database` (via `src/lib/db/materials.ts`, backing `useMaterials()`/`AppContext` and its own admin list) and `material_database` (via `src/lib/db/materialDatabase.ts`, the table actually used by the matcher and by assembly resolution). Several inline code comments dated `2026-06-22` confirm `spec_database` has been intentionally cut out of the pipeline/costing critical path in favor of `material_database` — it isn't dead, but treat `material_database` as canonical for anything pipeline/costing-related, and `spec_database` as a narrower, separate admin list.

**Known rough edges worth being aware of before you touch this area** (confirmed by reading the code, not speculation):
- `src/lib/cache/matcherDbCache.ts` exposes `invalidateMatcherMaterials/Labour/AssemblyBunches()`, but nothing calls them anywhere — an admin edit or bulk import can take up to the cache's 4-hour in-memory TTL (or until the server process restarts) to actually affect what `/api/match` sees.
- `src/services/matching/resolveMatchedLabour.ts` (added in the parent-child labour commit) isn't imported anywhere else in the codebase — the live two-pass parent→band lookup it implements is duplicated inline in `resolveMatchedMaterial.ts` and `assemblyRowResolver.ts` instead.

## 7. Calculations — one canonical function per value

Every cost/quantity total in the app has exactly one function that computes it:

- `aggregateProjectCosts()` (`src/lib/utils/projectCosting.ts`) — the only place `materialCostingData` is aggregated into `totalMaterial`, `totalLabor`, `byTrade`, and the flat `lineItems[]` that every tab reads.
- `applyMarkupChain()` (`src/lib/utils/markupChain.ts`) — the fixed-order chain: net direct cost → + GC → escalation → tax (material only) → burden (labor only) → overhead → profit → final total.
- `calc*` functions in `src/components/features/reports/markups/types.ts` — per-row General Requirements (Division 01) formulas (staffing, travel, admin, etc.).
- `resolveAssemblyRow()` / `computeFormulaQuantitiesFromDb()` (§6) — per-component quantity/cost resolution inside the assembly editor, which feeds into the above once a project is costed.

A mismatch between two tabs showing "the same" number is always a bug — the fix is to delete the duplicate computation, never to reconcile two formulas. Full rules: [`.claude/rules/calculations.md`](../../.claude/rules/calculations.md).

## 8. Auth & RBAC

Session cookies + bcrypt, no third-party auth provider. Three roles, in order of access: `Administrator` > `Team Lead` > `Estimator`. Every API route is wrapped in `withAuth` or `withRoleAuth` (`src/lib/auth/api-helpers.ts`) — there are no public endpoints, with one narrow exception: the daily trash-purge cron route falls back to allowing unauthenticated requests only when neither `CRON_SECRET` nor Vercel's own cron header is present (i.e. local/dev) — make sure `CRON_SECRET` is set in any non-Vercel deployment. `src/middleware.ts` handles route-level protection at the edge. Client-side role checks go through `useRBAC()` / `useCurrentUser()`.

## 9. Where to look for more detail

There's no separate architecture-docs folder — go straight to the source once you need subsystem-level detail:

| Topic | Where to look |
|---|---|
| Pipeline internals | `src/app/api/{extract,match,finalize}/route.ts`, `src/components/features/project/ImportFilesModal.tsx`, [`.claude/rules/pipeline.md`](../../.claude/rules/pipeline.md) |
| Matching engine | `src/services/matching/matchAssemblyMaterials.ts` (bunch/branch resolution), `resolveMatchedMaterial.ts` (labour parent/child pick) |
| Live assembly resolution | `src/lib/utils/assemblyRowResolver.ts`, `src/lib/utils/formulaEvaluator.ts`, `src/types/assemblyResolver.ts` |
| Reference database admin | `src/components/features/database/new/`, `src/app/api/{material-database,labour-database,assembly-bunch-database,database-import}/` |
| Cost/quantity formulas | `src/lib/utils/projectCosting.ts`, `src/lib/utils/markupChain.ts`, [`.claude/rules/calculations.md`](../../.claude/rules/calculations.md) |
| Database schema | `supabase/migrations/` (read in order — 022 through 025 are the most recent reference-database changes) |

## 10. Next

Read [FOLDER_STRUCTURE.md](FOLDER_STRUCTURE.md) to see where this all physically lives in the repo.
