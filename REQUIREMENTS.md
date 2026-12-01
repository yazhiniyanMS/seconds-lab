# Requirements (condensed from the product brief)

Status key: ✅ implemented + tested · 🟡 partial · ⏳ not started

| # | Requirement | Status |
|---|---|---|
| R1 | Local-first, offline, no account/API key/telemetry | ✅ (offline test) |
| R2 | Portable human-readable vault, app-independent | ✅ |
| R3 | Neurons with full schema, open type system, typed relations, history | ✅ |
| R4 | Vault structure, create/edit/rename/move/archive files, Markdown editor+preview | ✅ (UI + API) |
| R5 | Attachments/images, PDF indexing | 🟡 attachments folder only; no PDF text extraction |
| R6 | Import/export, preserved originals, inbox | ✅ (.md/.txt import, JSONL export) |
| R7 | Evidence-based manuals, freshness, citations, no overwrite of user edits, version history | ✅ repo overview generator; 🟡 single generator (architecture/API manuals not yet) |
| R8 | Hybrid retrieval with documented ranking | ✅ keyword/graph/entity/metadata; 🟡 semantic implemented, unverified with a real model here |
| R9 | Context tiers, budgets, presets, preview, dedup, transparency | ✅ |
| R10 | MCP server, all listed tools, schemas, permissions, logs, config generation | ✅ (+ project_list, project_resume, memory_graph, memory_archive) |
| R11 | Handoffs and resume without transcript | ✅ |
| R12 | Projects first-class, read-only git | ✅ |
| R13 | Memory formation pipeline, dedup, conflicts, consolidation, approval | ✅ rules-based + optional local-LLM extraction (quote-verified), link/contradiction suggestions |
| R14 | Memory health | ✅ |
| R15 | Sync-tool compatibility, conflicts, resolution UI, device id, backups | ✅ (simulated two-device test; real devices not verified) |
| R16 | Local API (auth, limits) and CLI | ✅ |
| R17 | Desktop UI, all screens | ✅ browser UI; ⏳ native Tauri shell |
| R18 | Security: threat model, path protection, audit, consent | ✅; ⏳ encryption at rest, keychain |
| R19 | Tests for all subsystems, synthetic datasets | ✅ 73 tests |
