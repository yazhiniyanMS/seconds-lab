# Roadmap

| Milestone | State |
|---|---|
| M0 Audit & architecture | done |
| M1 Vault foundation | done — gate met (create, add, close, reopen, search, edit, export, restore: tested) |
| M2 Neuron engine | done — gate met |
| M3 Graph & UI | **done** — scoped brains, filters/presets, 4 layouts, canvas renderer, detail/edge editing, timeline, discovery, persisted state; benchmarked 1k–25k (docs/PERFORMANCE.md) |
| M4 Hybrid retrieval | **next** — keyword/graph/metadata done; ⏳ real local embeddings, chunking, query syntax, retrieval evaluation, context preview editing |
| M5 Project intelligence & manuals | done — gate met for repo overview; ⏳ more generators (architecture, API surface, history) |
| M6 MCP | done — tested end-to-end with the official SDK client over stdio; ⏳ verify with Claude Code and Codex on the user's machine |
| M7 Session continuity | done — gate met (A hands off, B resumes via MCP: tested) |
| M8 Sync | done for simulated devices; ⏳ verify on two real devices |
| M9 Memory automation | rules-based done; ⏳ optional local-LLM extractor, relationship suggestions |
| M10 Hardening & release | ⏳ Tauri shell, packaging/installer, PDF indexing, encryption at rest, accessibility pass, perf tests |
