# Next session

## Current objective
**Milestone 4 — Hybrid retrieval, semantic search and context assembly.**

## Current status
M3 (graph) is complete and verified. Retrieval today: FTS5 BM25 + entity/alias + graph distance + metadata ranking
(`src/search/search.ts`), tiered budgeted context (`src/context/context.ts`), optional Ollama embeddings
(`src/search/embeddings.ts`) that have never run against a real model.

## Last completed step
Milestone 3 committed; 103/103 tests pass; benchmarks in `bench/results-graph.json` and `docs/PERFORMANCE.md`.

## Immediate next actions
1. Ask the owner before downloading an embedding model (size ~270 MB for `nomic-embed-text` via Ollama; Ollama 0.40 is
   installed and running with no models). Alternative to evaluate: a small ONNX model (e.g. bge-small / all-MiniLM)
   run in-process — compare quality, footprint, Apple Silicon + CPU support (document in EMBEDDING_MODELS.md).
2. Build `bench/retrieval-eval.ts`: labelled synthetic dataset (≥200 memories, ≥30 queries covering facts, projects,
   decisions, history, aliases, missing entities, relationship traversal, manuals, contradictions); report recall@k,
   precision, MRR, unrelated-hit rate, latency — keyword-only vs hybrid. Record real numbers only.
3. Chunking: replace heading-only sections (`splitSections` in `src/index/indexer.ts`) with heading+paragraph-aware
   chunks that keep code blocks/tables intact and carry start/end lines, hierarchy and hash.
4. Query syntax (`project:`, `type:`, `person:`, `tag:`, `source:`, `status:`, quoted phrases, prefix*), highlighting, pagination.
5. Context preview interactions (remove/add/expand items, exclude categories, save retrieval presets) in the Search & Context screen.
6. Contradiction surfacing in context packages (use `contradicts` edges and health's conflict detection).

## Relevant files
`src/search/search.ts` (ranking), `src/search/embeddings.ts`, `src/context/context.ts`, `src/index/indexer.ts`
(sections/FTS), `src/index/db.ts` (migrations — add v4 for chunks), `src/api/server.ts`, `src/mcp/server.ts`
(memory_context/memory_search), `src/ui/index.html` (Search & Context view), `docs/PERFORMANCE.md`.

## Important decisions (do not reverse unknowingly)
* Files are the source of truth; indexes are per-device and rebuilt by migrations (see DECISIONS.md D3, D9).
* Graph state is device-local, never in the vault (D10).
* Never report semantic search as working unless a real model produced the vectors.

## Commands
```bash
npm test
```
```bash
npm run typecheck
```
```bash
node --expose-gc bench/graph-bench.ts 1000 5000 10000 25000
```
```bash
node examples/create-demo-vault.ts /tmp/demo && node bin/brain.js ui --vault /tmp/demo
```

## Owner input required
* Approval to download an embedding model (disk + network).
* Whether to keep working in the GitHub repo (`yazhiniyanMS/seconds-lab`) and push after each milestone.
