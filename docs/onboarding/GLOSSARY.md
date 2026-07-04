# Glossary

Terms you'll hit constantly in the code, the rule files, and conversations about this project. Split into domain (drywall estimating) and codebase (this app's own vocabulary) terms.

## Domain terms

| Term | Meaning |
|---|---|
| **Assembly** | A wall or ceiling type (e.g. `W14`, `WEF1`) — a specific combination of layers (board, studs, insulation, etc.) with a fire/STC rating, defined in the spec PDF. |
| **Takeoff** | The Excel sheet listing *quantities* — how much of each assembly type exists, by level/floor, height, and length/area. Doesn't describe materials, just quantities. |
| **Spec PDF** | The architectural/specification document describing assembly types and their material makeup — the unstructured input to Step 1 (extract). |
| **Material Database** | Ambiguous term — there are now two tables. `material_database` is the current, canonical one used by matching/costing (managed at `/database`). `spec_database` is an older, narrower materials list (`useMaterials()`/`AppContext`) that's been cut out of the pipeline as of 2026-06-22 but still exists with its own admin routes. See ARCHITECTURE.md §6. |
| **Labour Database** (`labour_database` table) | Labor tasks and rates. One row per **parent** labour code, holding a JSONB array of height-band variants (see "Labour band" below) — not one row per band as it used to be. |
| **Assembly Bunch** / **Branch** (`assembly_bunch_database` table) | A BOM template for one classified assembly branch (e.g. `FR-WALL`, `DW-SGL-CLG`) — a fixed list of material line items, some with an exact code, some with a placeholder resolved dynamically at match time. This is what turns an AI-classified spec line into a concrete parts list. |
| **Labour band** | A height-range variant of a parent labour code (e.g. Standard/High/Very High), stored as one entry in a `labour_database` row's `labour_bands` JSONB array. Chosen at match/render time based on wall height. |
| **Waste Factor** | A percentage markup applied to raw material quantity to account for cutoffs/waste — applied in `resolveProjectMaterial.ts`, never inlined elsewhere. |
| **GC / General Requirements (Division 01)** | Non-material, non-labor project overhead costs — staffing/supervision, travel & hotel, admin, inflation. Lives in the Markups tab, computed in `src/components/features/reports/markups/`. |
| **Markup Chain** | The fixed sequence of percentage-based adjustments applied to net direct cost to reach the final total: escalation → tax (material only) → burden (labor only) → overhead → profit. See [`.claude/rules/calculations.md`](../../.claude/rules/calculations.md) §3. |
| **Override** | A user-edited unit cost or quantity that supersedes the AI/DB-derived value for a specific project, without mutating the underlying material/costing data. Flows through `overrideMap`. |

## Codebase / pipeline terms

| Term | Meaning |
|---|---|
| **`runId`** | Unique ID for one pipeline execution, tracked in `pipeline_runs`. Every pipeline step call requires one — it's what makes steps retryable/idempotent. |
| **`assembly_extractions`** | DB table holding Step 1 (extract) output — raw AI-read assembly data from the PDF. |
| **`material_matches`** | DB table holding Step 2 (match) output — extracted materials matched against the material database. |
| **`takeoff_outputs`** | DB table holding the parsed Excel takeoff (Step 0, pre-flight). |
| **`final_outputs`** | DB table holding Step 3 (finalize) output — the merged, formula-evaluated, takeoff-enriched result. This is what `/api/assembly-data` maps into `WallAssembly[]` for the UI. |
| **`WallAssembly[]`** | The client-facing shape of an assembly, produced server-side by `mapFinalOutputToWallAssemblies()` — the browser never sees raw `final_outputs` rows. |
| **`ProjectCosts`** | The single canonical aggregated-cost object (`totalMaterial`, `totalLabor`, `netDirectCost`, `byTrade`, `lineItems[]`), produced once by `aggregateProjectCosts()` and consumed by every tab. |
| **`priceMap`** | `Record<code, { cost, per }>` — database prices keyed by material code, used as the fallback price source when a line item has no AI-set `unit_cost` override. |
| **`overrideMap`** | Per-project map of user-edited cost/quantity overrides, keyed by material code, applied inside `aggregateProjectCosts()` — never applied ad hoc in a component. |
| **`durationWeeks`** | Project duration, derived from `startDate`/`endDate` in `ProjectInfoPanel`, and the single input that drives every duration-based GC formula (staffing, travel, etc.). |
| **`ai_prompts` table** | Where the pipeline's AI prompt lives (currently only Step 1/extract uses one — Step 2/match is rule-based and Step 3/finalize's normal path is a code merge, not AI). Prompts are versioned and edited via the dashboard by Administrators — never hardcoded in source. |
| **`spec_database`** | The Supabase table backing the global materials list surfaced via `useMaterials()` — see "Material Database" above for how this differs from `material_database`. |
| **`embeddedMatRow` / `embeddedLabRow`** | The matched `material_database`/`labour_database` row, snapshotted onto an `AssemblyComponent` at match time. First-priority data source in `resolveAssemblyRow()` — see "Live assembly resolution" below. |
| **`resolveAssemblyRow()`** (`src/lib/utils/assemblyRowResolver.ts`) | The single function every column in the assembly editor table goes through. Recomputes quantity/cost **live on every render** — nothing about a line item's total is a stored number. Precedence: embedded row → live `material_database`/`labour_database` lookup → user override. |
| **Live assembly resolution** | The pattern above: `final_output` freezes *which* material/labour matched, but not the computed totals — those are always re-derived from formulas at render time using current takeoff data and overrides. Explains why editing a height or override updates totals instantly without a pipeline re-run. |
| **`parent_code`** | The labour code shared by all height-band variants of one labour task (see "Labour band"). Materials reference a parent code (`wallLabourCode` etc.), not a specific band. |
| **RBAC roles** | `Administrator` > `Team Lead` > `Estimator`, in descending access order. Enforced server-side via `withRoleAuth`; checked client-side via `useRBAC()`. Reference-database edits (materials/labour/assembly-bunches) require Administrator or Team Lead — Estimators can view only. |

## Where formulas are documented

Every non-trivial formula in the codebase should carry a JSDoc comment naming its source (a person, a formula sheet, or "industry standard / assumed"). If you add a new one, follow the same convention — see [`.claude/rules/calculations.md`](../../.claude/rules/calculations.md) §7.
