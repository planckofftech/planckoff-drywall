# Folder Structure

This is an annotated map of the repo. Paths are relative to the project root.

```
├── CLAUDE.md                  Index of all Claude Code rules — read first, always
├── .claude/rules/             The actual rule files (frontend, backend, database, typescript,
│                               state-management, pipeline, calculations, markups-general-requirements)
├── .env.example                Template for required/optional env vars — see GETTING_STARTED.md
├── supabase/migrations/        SQL migrations — the source of truth for schema (numbered, sequential)
├── docs/
│   └── onboarding/              ← you are here — the documentation entry point for this repo
├── src/
│   ├── app/
│   │   ├── api/                  One folder per domain, route.ts per HTTP-method group (48 routes), incl.:
│   │   │   ├── extract/, match/, finalize/, parse-takeoff/, assembly-data/   Pipeline (ARCHITECTURE.md §5)
│   │   │   ├── material-database/, labour-database/,                        Reference-DB admin CRUD,
│   │   │   │   assembly-bunch-database/ (each with [id]/ + [id]/restore/)   soft-delete + restore (§6)
│   │   │   ├── database-import/                                             Bulk Excel import for the 3 DBs
│   │   │   └── cron/cleanup-database-trash/                                 Daily job, hard-purges trash >30d old
│   │   ├── (protected)/(app)/    Authenticated pages: dashboard, database (the reference-DB admin UI), team,
│   │   │                          admin, profile, prompts
│   │   ├── (protected)/project/  The project workspace (assemblies, materials, labor, markups, reports)
│   │   ├── login/, set-password/ Unauthenticated pages
│   │   └── middleware.ts          Edge-level route protection
│   ├── components/
│   │   ├── ui/                   Shared primitives — Button, Modal, Input, Select, Card, Toast, etc.
│   │   │                          Always reuse from here; never rebuild a primitive
│   │   ├── features/              Domain components, one folder per feature area:
│   │   │   ├── reports/            Reports.tsx, Markups.tsx, LaborView.tsx, MaterialsView.tsx, MatLabView.tsx
│   │   │   │   └── markups/          General Requirements sub-components + types.ts (formulas live here)
│   │   │   ├── database/new/        The 3-database admin UI: DatabasePage.tsx (tab shell), MaterialDatabaseTab,
│   │   │   │                        LabourDatabaseTab, AssemblyBunchTab, ItemFormSheet (add/edit one row),
│   │   │   │                        DatabaseUploadModal (bulk Excel import), TrashSheet (soft-delete recovery).
│   │   │   │                        Built on `shadcn` components, not `components/ui` — a deliberate deviation
│   │   │   │                        for this admin area (see ARCHITECTURE.md §3).
│   │   │   ├── project/             editor-tabs/ComponentsList.tsx is where live assembly resolution (§6)
│   │   │   │                        actually renders — the most important file to read for that flow
│   │   │   ├── assemblies/, team/, admin/, dashboard/, auth/
│   │   ├── layout/                App shell (nav, sidebar, etc.)
│   │   └── shadcn/                shadcn/Radix-based components — currently used by the database admin area
│   ├── context/                  AppContext, AuthContext, ProjectDataContext, PipelineContext,
│   │                              NavigationLoadingContext — see ARCHITECTURE.md §4
│   ├── hooks/                     useCurrentUser, useProjectData, useRBAC, useFieldOverride,
│   │                               useReportFilters, useLocalStorage
│   ├── lib/
│   │   ├── auth/                  withAuth, withRoleAuth, session validation, RBAC helpers
│   │   ├── db/                    Repository layer — one file per table, incl. two materials repos that hit
│   │   │                          two different tables on purpose (see ARCHITECTURE.md §6):
│   │   │                          materials.ts → spec_database (legacy-ish, narrower scope now)
│   │   │                          materialDatabase.ts → material_database (canonical for pipeline/costing)
│   │   │                          labourDatabase.ts, assemblyBunchDatabase.ts → the other two reference tables
│   │   │                          project.ts, team.ts, pipelineRuns.ts, pipelineOutputs.ts, aiPrompts.ts, …
│   │   ├── api/                   ApiResponse helpers (success/failure), cookie utils
│   │   ├── supabase/              client.ts (browser, anon key), server.ts (supabaseAdmin, service role)
│   │   ├── cache/                 Two separate in-memory caches — don't confuse them:
│   │   │                          materialDbCache.ts → caches spec_database, 1h TTL
│   │   │                          matcherDbCache.ts  → caches material_database + labour_database +
│   │   │                                                assembly_bunch_database for /api/match, 4h TTL;
│   │   │                                                its invalidate*() functions exist but are currently
│   │   │                                                never called — see ARCHITECTURE.md §6
│   │   ├── matching/               Lower-level matcher engine (scoring rules, normalizer) used by services/matching
│   │   └── utils/                 Pure functions: projectCosting.ts, markupChain.ts, formulaEvaluator.ts,
│   │                               assemblyRowResolver.ts (live per-component resolution, ARCHITECTURE.md §6),
│   │                               assemblyJsonMapper.ts, materialNormalizer.ts, calculationUtils.ts, …
│   ├── services/                  Orchestration + AI integrations (flat — services don't call each other):
│   │   ├── openrouter/             extractAssemblies (AI, Step 1), finalizeAssemblies (AI, fallback only),
│   │   │                           matchMaterials, parseWallSpec
│   │   ├── matching/               matchAssemblyMaterials.ts (the real bunch/branch + placeholder resolution
│   │   │                           engine used by /api/match), matchAllAssemblies.ts, resolveMatchedMaterial.ts
│   │   │                           (also does the labour parent→band lookup). resolveMatchedLabour.ts exists
│   │   │                           but is currently unused/dead code — don't assume it's load-bearing.
│   │   ├── finalize/               mergeTakeoffWithMaterialMatch (the normal, non-AI finalize path)
│   │   ├── takeoff/                parseRawTakeoff, parseOSTSheet
│   │   └── pipeline/               shared pipeline orchestration helpers (its README.md is stale/inaccurate
│   │                               about the match step and about a unified pipeline route — trust the actual
│   │                               route code in src/app/api/ over that README)
│   ├── types/                     index.ts (core domain types) + auth/, team/, takeoff/, pipeline/,
│   │                               assembly/, reports/, wallSpec/, permissions/ sub-folders, plus
│   │                               assemblyResolver.ts and databases.ts (MaterialDatabaseRow, LabourDatabaseRow
│   │                               + LabourBandEntry, AssemblyBunchItem/Branch — the new reference-DB shapes)
│   ├── constants/                  roles.ts, project.ts, formulas.ts, defaultAssemblies.ts, wasteFactor.ts, …
│   └── workers/                    reportExport.worker.ts — off-main-thread export generation
```

## Rules of thumb for "where does this go"

- **A new page** → `src/app/(protected)/(app)/<page>/page.tsx`, wrapped per [`.claude/rules/frontend.md`](../../.claude/rules/frontend.md) §13.
- **A new API route** → `src/app/api/<domain>/route.ts`, wrapped in `withAuth`/`withRoleAuth`, calling a service or repository — never Supabase directly. See [`.claude/rules/backend.md`](../../.claude/rules/backend.md).
- **A new Supabase table** → migration in `supabase/migrations/`, then a repository file in `src/lib/db/`, then a type in `src/types/`.
- **A new reusable formula/calculation** → `src/lib/utils/` (project-wide) or `markups/types.ts` (GC-section-specific) — never inline in a component. See [`.claude/rules/calculations.md`](../../.claude/rules/calculations.md).
- **A new UI primitive** → only if genuinely missing from `src/components/ui/` — check there first. (Exception: the database admin area under `src/components/features/database/new/` uses `shadcn` components instead.)
- **A new pipeline step or prompt** → see [`.claude/rules/pipeline.md`](../../.claude/rules/pipeline.md) — prompts belong in the `ai_prompts` table, not source files. Remember Step 2 (match) and the normal Step 3 (finalize) path don't use AI at all — only Step 1 does.
- **A change to material/labour/assembly-bunch reference data behavior** → read ARCHITECTURE.md §6 first. Editing `material_database`/`labour_database`/`assembly_bunch_database` rows through the admin UI or bulk import can take up to 4 hours to reach `/api/match` due to an un-invalidated cache — don't assume an edit is live immediately.

## Next

Read [GLOSSARY.md](GLOSSARY.md) for the domain and codebase terminology used throughout the code and these docs.
