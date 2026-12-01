# Next session

## Objective
Verify MCP with a real client, then verify semantic retrieval with a local model and add a retrieval benchmark.

## Start here
```bash
npm install && npm test && npm run typecheck
```
Read STATUS.md, ROADMAP.md, IMPLEMENTATION_PLAN.md (priority list), ARCHITECTURE.md (ranking + context).

## Steps
1. `node bin/brain.js init ~/BrainVault` (if no vault), then `node bin/brain.js mcp config` and run the Claude Code line.
   `claude mcp list` must show brainos connected. In Claude Code call memory_context / memory_save / project_handoff.
   Confirm entries in `brain audit`. Record results in STATUS.md.
2. With user approval to download a model: `ollama pull nomic-embed-text`; `brain config embedding ollama nomic-embed-text`; `brain embed`.
   Add `test/benchmark/` with ~200 synthetic memories + 30 labelled queries; report recall@5 keyword vs hybrid. Tune weights in `src/vault/settings.ts`.
3. Timeline view (`src/ui/index.html` V.timeline + `/api/timeline` over events/decisions/handoffs by date).
4. Perf: generate 10k neurons; measure scan, search p95, neighbourhood; add to TESTING.md.

## Relevant files
`src/search/search.ts`, `src/search/embeddings.ts`, `src/mcp/server.ts`, `src/mcp/config.ts`, `src/context/context.ts`, `src/ui/index.html`, `src/api/server.ts`.

## Blockers
* Embedding model download needs the user's go-ahead (several hundred MB).
* Real-client MCP test needs the user to run `claude mcp add` (changes their Claude Code config).
