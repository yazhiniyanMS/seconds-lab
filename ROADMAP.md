# Roadmap

| Milestone | State |
|---|---|
| M0 Audit & architecture | done |
| M1 Vault foundation | done — gate met (create, add, close, reopen, search, edit, export, restore: tested) |
| M2 Neuron engine | done — gate met |
| M3 Graph & UI | **done** — scoped brains, filters/presets, 4 layouts, canvas renderer, detail/edge editing, timeline, discovery, persisted state; benchmarked 1k–25k (docs/PERFORMANCE.md) |
| M4 Hybrid retrieval | **done** — local embeddings (2 models, calibrated), chunking, query syntax, context engine v2, evaluation (docs/RETRIEVAL_EVALUATION.md) |
| M5 Project intelligence & manuals | **done** — read-only analysis, 5 cited generators, git-aware freshness, import/reindex/remove, dashboard, PDF text |
| M6 MCP | **next** — stdio server works (SDK client tested); ⏳ full tool surface (sessions, timeline, related, consolidate…), HTTP transport, attribution, conflict-safe writes, real Claude Code verification |
| M7 Session continuity | done — gate met (A hands off, B resumes via MCP: tested) |
| M8 Sync | done for simulated devices; ⏳ verify on two real devices |
| M9 Memory automation | rules-based done; ⏳ optional local-LLM extractor, relationship suggestions |
| M10 Hardening & release | ⏳ Tauri shell, packaging/installer, PDF indexing, encryption at rest, accessibility pass, perf tests |
