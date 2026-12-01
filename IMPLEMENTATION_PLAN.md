# Implementation plan

Order follows ROADMAP.md. Remaining work, in priority order:
1. **Real-client MCP verification** — register with Claude Code (`brain mcp config`), run search/context/handoff; record result in STATUS.md.
2. **Semantic verification** — `ollama pull nomic-embed-text`, `brain config embedding ollama nomic-embed-text`, `brain embed`;
   add a retrieval-quality benchmark (`test/fixtures` + recall@k) comparing keyword vs hybrid.
3. **Graph/timeline** — timeline view of events/decisions/handoffs; perf test with 10k synthetic neurons (index time, search latency, neighbourhood latency).
4. **Manual generators** — architecture (module map from imports), API surface (exported symbols), history (commit groups), each citing sources.
5. **PDF indexing** — text extraction behind an optional dependency; store extracted text as derived data only.
6. **Tauri shell** — wrap the existing UI and API; native file picker for vault location; tray for watcher.
7. **Encryption at rest** (only with a vetted design) and OS keychain for the API token.
8. **Packaging** — npm package / installer; `brain` on PATH; launch-at-login watcher option.
