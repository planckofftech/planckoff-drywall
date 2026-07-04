# Onboarding — Start Here

Welcome to **PlanckOff** (package name `drywallspec-estimator`) — a Next.js app that turns a wall/ceiling spec PDF + an Excel takeoff into a priced drywall/framing estimate.

Read these in order during your first few days:

| # | Doc | Read this to understand… |
|---|-----|---------------------------|
| 1 | [GETTING_STARTED.md](GETTING_STARTED.md) | How to install, configure env vars, and run the app locally |
| 2 | [ARCHITECTURE.md](ARCHITECTURE.md) | The system as a whole — stack, layers, data flow, pipeline, auth |
| 3 | [FOLDER_STRUCTURE.md](FOLDER_STRUCTURE.md) | Where things live in `src/` and why |
| 4 | [GLOSSARY.md](GLOSSARY.md) | Domain terms (assembly, takeoff, GC…) and codebase terms (runId, ProjectCosts…) |

## After this folder

This folder gives you the map. Once you're oriented, the project also has rule files that govern *how* to write code — Claude Code (and human contributors) are expected to follow them:

- [`CLAUDE.md`](../../CLAUDE.md) — top-level index of the rules below
- [`.claude/rules/frontend.md`](../../.claude/rules/frontend.md) — components, Tailwind tokens, tab pattern, UI primitives
- [`.claude/rules/backend.md`](../../.claude/rules/backend.md) — API routes, auth wrappers, response format
- [`.claude/rules/database.md`](../../.claude/rules/database.md) — Supabase repository pattern
- [`.claude/rules/typescript.md`](../../.claude/rules/typescript.md) — types, utilities, constants conventions
- [`.claude/rules/state-management.md`](../../.claude/rules/state-management.md) — `useProjectData`, contexts, override flow
- [`.claude/rules/pipeline.md`](../../.claude/rules/pipeline.md) — extract → match → finalize pipeline rules
- [`.claude/rules/calculations.md`](../../.claude/rules/calculations.md) — single-source-of-truth cost/quantity formulas
- [`.claude/rules/markups-general-requirements.md`](../../.claude/rules/markups-general-requirements.md) — Markups tab / GC sections

**A caution on the rule files**: they describe the intended/target conventions, and mostly match reality, but this codebase is mid-refactor (see recent `WIP:` commits) and at least one rule file has drifted from the actual implementation — [`.claude/rules/pipeline.md`](../../.claude/rules/pipeline.md) implies AI is used for material matching (Step 2); it isn't (that step is now rule-based/CPU-only, and a large new reference-database + live-resolution system has been built since that rule file was last updated). [ARCHITECTURE.md](ARCHITECTURE.md) §5–6 has the verified-against-code version. If you find another mismatch, trust the code and flag it rather than assuming the rule doc is current.

This `docs/onboarding/` folder is the documentation entry point for this repo. If you need subsystem-level detail beyond what's here, your best source is the code itself (`src/services/matching/`, `src/lib/utils/assemblyRowResolver.ts`, `supabase/migrations/`) — cross-checked against the rule files, not assumed from them.
