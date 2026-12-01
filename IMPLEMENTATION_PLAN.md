# Implementation plan

Order follows ROADMAP.md. Next milestone: **M5** (see NEXT_SESSION.md for the step list). Remaining work, in priority order:
1. **Real-client MCP verification** — register with Claude Code (`brain mcp config`), run search/context/handoff; record result in STATUS.md.
2. ~~Semantic verification~~ — done in Milestone 4 (docs/RETRIEVAL_EVALUATION.md). Original note: `ollama pull nomic-embed-text`, `brain config embedding ollama nomic-embed-text`, `brain embed`;
   add a retrieval-quality benchmark (`test/fixtures` + recall@k) comparing keyword vs hybrid.
3. ~~Graph/timeline~~ — done in Milestone 3 (see STATUS.md, docs/KNOWLEDGE_GRAPH.md).
4. **Manual generators** — architecture (module map from imports), API surface (exported symbols), history (commit groups), each citing sources.
5. **PDF indexing** — text extraction behind an optional dependency; store extracted text as derived data only.
6. **Tauri shell** — wrap the existing UI and API; native file picker for vault location; tray for watcher.
7. **Encryption at rest** (only with a vetted design) and OS keychain for the API token.
8. **Packaging** — npm package / installer; `brain` on PATH; launch-at-login watcher option.
