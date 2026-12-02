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
| M10 Hardening & release | **done** — installable package + GitHub release workflow, CI (Linux/macOS, Node 24/26), doctor, crash/corruption recovery, security audit, onboarding, a11y + theme; ⏳ signed desktop installers (owner certificates), encryption at rest, Windows |
| M11 Android companion | **in progress** — protocol port verified live against desktop + relay; app builds; ⏳ on-device run (emulator blocker), release signing |
| M12 Integrations & extensions | **done** — scoped API keys, /v1 REST over the MCP tool layer, TS + Python SDKs, pinned plugins with temporary keys, automations (schedule/events), UI; ⏳ hosted third-party connectors (by design: plugins) |
| M13 Personal intelligence | **done** — Today (next actions, goal momentum, insights), weekly reviews in the vault, `today_overview` MCP tool, `review.weekly` automation; all evidence-based |
| M14 iOS companion | **done for the simulator** — Swift protocol port verified live + app run on the iPhone 18 Pro simulator; ⏳ physical device, signing/App Store, share extension, widgets |
| M15 Browser extensions | **done (not browser-tested)** — MV3 extension, minimal permissions, proposals only; tested against the live API |
| M16 Self-hosted infrastructure | **done (host-side untested)** — relay token gating, stats/metrics, consistent backup/restore, migration, Docker/compose/Caddy/systemd files, docs |
| M17 Developer ecosystem | **done** — OpenAPI 3.1 from the tool registry, versioned JSON Schemas validated against real vaults, plugin test harness, compatibility policy, developer guide |


## UI/product backlog (2026-12-02)
* Tasks screen across projects; task due dates need a data-model decision.
* Native QA matrix in light theme at 900×600; keyboard-only walkthrough of every screen.
* Sync pins/recents via the vault (decision pending, see DECISIONS.md).
* Multi-vault "switch workspace" (needs backend support).
