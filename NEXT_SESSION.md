# Next session

## Current objective
**Milestone 5 — Project intelligence, repository analysis and evidence-based technical manuals.**

## Current status
M1–M4 complete and verified (see STATUS.md). Project intelligence today: projects, tasks, STATUS/HISTORY, handoffs,
read-only git state, and one evidence-based generator (`src/projects/manuals.ts`: repository overview with hashed
source citations, freshness, user-edit protection).

## Last completed step
Milestone 4 committed and pushed; 127/127 tests; evaluation and benchmarks in `bench/results-*.json`.

## Immediate next actions
1. Source analysis without executing project code: language detection, module map from imports (TS/JS, Python, Rust,
   Go, Swift via regex/lightweight parsers; evaluate tree-sitter WASM as an optional dependency), exported symbols,
   entry points, test files, build/config files. Store as derived index tables (`symbols`, `modules`, `imports`), not in the vault.
2. Generators (each cites file:line + hash, never invents): architecture/module map, API surface, dependency graph,
   development commands, testing, history (commit groups by area), current state; all through the existing
   user-edit protection and proposal flow.
3. Git intelligence: changed files since last manual verification → stale sections; link commits to session handoffs.
4. Project import/removal/reindex; manual folder selection; project dashboard in the UI (overview, freshness, sections).
5. PDF text extraction (optional dependency, derived text only) — also closes the M4 indexing gap.

## Relevant files
`src/projects/manuals.ts`, `src/projects/git.ts`, `src/projects/projects.ts`, `src/index/db.ts` (add migration v5),
`src/api/server.ts`, `src/mcp/server.ts`, `src/ui/index.html` (Projects view).

## Important decisions (do not reverse unknowingly)
D3 files are truth; D8 manuals only from cited evidence; D9 derived data may be rebuilt by migrations; D14 calibrated
local embeddings; D17 durable knowledge does not decay. Git access stays read-only (`src/projects/git.ts` allow-list).

## Commands
```bash
npm test
```
```bash
npm run typecheck
```
```bash
node bench/retrieval-eval.ts --misses
```
```bash
node bin/brain.js model list
```

## Owner input required
None for M5. (Pushes to github.com/yazhiniyanMS/seconds-lab are authorised.)
