# Roadmap

| Milestone | State |
|---|---|
| M0 Audit & architecture | done |
| M1 Vault foundation | done — gate met (create, add, close, reopen, search, edit, export, restore: tested) |
| M2 Neuron engine | done — gate met |
| M3 Graph & UI | **done** — scoped brains, filters/presets, 4 layouts, canvas renderer, detail/edge editing, timeline, discovery, persisted state; benchmarked 1k–25k (docs/PERFORMANCE.md) |
| M4 Hybrid retrieval | **done** — local embeddings (2 models, calibrated), chunking, query syntax, context engine v2, evaluation (docs/RETRIEVAL_EVALUATION.md) |
| M5 Project intelligence & manuals | **done** — read-only analysis, 5 cited generators, git-aware freshness, import/reindex/remove, dashboard, PDF text |
| M6 MCP | **done** — 38 tools, stdio + Streamable HTTP, attribution, conflict-safe writes, verified with Codex CLI |
| M7 Session continuity | **done** — sessions, resume engine, interrupted recovery, Sessions UI, verified cross-provider with Codex |
| M8 Sync | **done** — E2E-encrypted relay sync, pairing (QR + SAS), revoke, recovery, background sync, Devices UI; ⏳ LAN/mDNS, key rotation, physical-device test |
| M9 Memory automation | **done** — local-model extraction (quote-verified), link/contradiction suggestions, measured floors (docs/MEMORY_INTELLIGENCE.md); was: rules-based done; ⏳ optional local-LLM extractor, relationship suggestions |
| M10 Hardening & release | **next** — ⏳ Tauri shell, packaging/installer, PDF indexing, encryption at rest, accessibility pass, perf tests |
