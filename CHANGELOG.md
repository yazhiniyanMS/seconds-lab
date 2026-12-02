# Changelog

## Unreleased — product transformation sprint (2026-12-02)
* Quick Capture (⌘⇧N, ⌘⇧T for a task) with `POST /api/capture`; keyboard registry (no duplicate shortcuts) and a reference in Settings.
* Pins, recents and search history (device-local); sidebar "Pinned"; Spotlight home with commands (capture, task, import, recent session, review).
* Knowledge → Memories mode (filters, sort, compact rows, preview, multi-select, context menu); relationship explorer and contextual Actions menus.
* Daily Review; Overview with recent decisions/activity and customization; Activity feed (categories, day groups, dismiss).
* Sessions: start, save checkpoints (`POST /api/sessions`, `/api/session/:id/checkpoint`), evidence-based handoff readiness, compare two sessions.
* Memory Inbox triage workspace (batch approve/reject with safeguards, duplicates, related memories, project/tags).
* Knowledge import (`/api/import/preview|commit`): Markdown, text, JSON, CSV with validation and duplicate detection.
* Project tabs: Knowledge, Milestones & blockers, Activity. AI Connections: Troubleshooting. New-memory draft recovery.
* Toolbar actions overflow into a "More" menu when space is short. New Tasks screen (`GET /api/tasks`).
* Theme, accent and sidebar state persist through device-local ui-state (the native web view does not keep localStorage).

## Unreleased — macOS design language (second redesign)
* Native window chrome: transparent unified title bar, page drawn under it, drag regions, traffic-light safe area.
* Apple-style tokens (graphite/mint, light + dark), system font stack, 24px titles, hairline separators, soft elevation only
  for floating surfaces. Segmented tabs, native-style selects, 28px controls, focus rings, reduced-motion support.
* Shell: Finder-style sidebar, 52px toolbar (sidebar toggle, back/forward, title, page actions, search, inspector toggle).
* Spotlight overlay: ⌘K search + commands (⌘⇧P command mode, ⌘F in the app): memories, documents, projects, people, tasks, sessions.
* Editor: title-first writing surface with a collapsible inspector; advanced metadata under “More options”.
* Projects: tabbed workspace (Overview, Tasks, Sessions, Decisions, Manuals, Code, Documents). AI Connections tabs renamed
  (Overview, Agents, Server, Permissions, Setup, API access). Go menu: ⌘7 AI Connections, ⌘8 Settings.

## Unreleased — Interface restructure and visual redesign
* Grouped, collapsible sidebar (Workspace / Personal / Engineering / System; real screens only; tooltips when collapsed).
* One design system (`src/ui/app.css`, `src/ui/ui.js`): solid graphite/mint tokens, no gradients/glow/blur, shared page
  header, widths, tabs, dialogs, code blocks, status, expandable panels. Native `confirm/prompt` replaced by in-app dialogs.
* New Memory is a knowledge editor (type, tags, Markdown + preview, `[[` link autocomplete, metadata, validation, unsaved-changes guard).
* AI Connections is a tabbed workspace (Overview, Agents, Server & Transport, Permissions, Setup). Clients are shown as
  verified or unverified with evidence; nothing is reported connected without a recorded call. `/api/mcp` adds `known_clients` and `policy`.
* `GET /api/neuron/:id` adds relationship `titles`. No security control loosened.

## Unreleased — Milestone 14: iOS companion
* `ios/`: SwiftUI app + `BrainSyncKit` (CryptoKit): pairing (QR/text + code), capture (typed, photo OCR), offline FTS5
  search, projects/tasks/handoffs, Keychain keys. Verified against the desktop (vectors + live relay) and run on the
  iPhone 18 Pro simulator. `scripts/android-e2e.ts ios` runs the live scenario.
* Captures without a title are named after their first line (iOS and Android).

## Unreleased — Milestones 15–17 and the macOS app
* macOS app (`macos/`): native SwiftUI shell with the engine bundled, menu bar item, shortcuts, native dialogs, login item.
* Browser extension (`extension/`): MV3, minimal permissions, saves pages/selections/links as proposals; the API accepts
  extension origins on `/v1` only.
* Self-hosting: relay operator token for stats/`/metrics`, consistent backup/restore (`brain relay backup|restore|stats`),
  docker-compose + Caddy + systemd files, SELF_HOSTING.md.
* Developer platform: OpenAPI 3.1 generated from the tool registry, versioned JSON Schemas (validated against real
  vaults), plugin test harness (`brain plugin test`), COMPATIBILITY.md, DEVELOPER_GUIDE.md, CONTRIBUTING.md.

## Unreleased — Milestone 13: personal intelligence
* `brain today` / Overview → Today: next actions across projects, goal momentum, interrupted sessions, insights —
  each with evidence. MCP tool `today_overview` (40 tools).
* Weekly reviews written to `reviews/<year>-W<nn>.md`; never overwrite a review you edited; `review.weekly` automation.
* Automations record scheduled runs at the tick time (fixes a re-run around midnight).

## Unreleased — Milestone 12: integrations
* Scoped API keys (`brain token`), integration API `/v1` exposing the 39 tools over REST with identical permissions,
  attribution and audit; TypeScript and Python SDKs; plugins (pinned to their code, temporary scoped keys, timeouts);
  automations from `system/automations.yaml` (every/at/on); keys, automations and plugins in AI Connections.
* Search: filter-only queries (e.g. `type:decision since:2026-11-24`) now list matching items instead of nothing.

## Unreleased — Milestone 11 (in progress): Android companion
* `android/`: Kotlin/Compose app — QR or text pairing with confirmation code, capture (typed, voice, on-device OCR)
  into `inbox/raw`, offline full-text search, projects/tasks/handoffs, background end-to-end-encrypted sync,
  Android Keystore-wrapped keys.
* Protocol port verified against the desktop: test vectors (`scripts/android-vectors.ts`) and a live end-to-end run
  through a real relay (`scripts/android-e2e.ts`). Not yet run on a device.

## 0.10.0 — 2026-12-01 — Milestone 10: hardening and release
* Installable package: `npm pack` compiles to `dist/` (Node cannot strip types in node_modules); GitHub release
  workflow with tarball and SHA256SUMS; CI on Linux/macOS with Node 24 and 26 that installs the packed tarball.
* `brain start` (creates a vault if needed and opens the app), `brain init --example`, `brain --version`.
* `brain doctor [--fix]`; corrupt index rebuilt automatically; sync state moved to its own `sync.db`.
* Security: relay vault-id squatting fixed, relay registration token, failed sync setup can be retried.
* UI: New memory screen, empty-vault onboarding, graphite + muted-mint theme with light mode and accent presets,
  accessibility fixes (labels, headings, focus ring, announced toasts, skip link).

## 0.8.0 — 2026-12-01 — Milestone 9: memory intelligence
* Optional local-model extraction through Ollama; every memory must quote its source verbatim or it is dropped.
* Relationship suggestions from mentions, embeddings (measured per-model floors) and IDF lexical overlap.
* Contradiction detection proposes supersession; rejecting keeps both memories.
* Consolidation finds near-duplicates without comparing every pair.
* `brain model extractor`, `brain inbox process --llm`, `brain inbox suggest`; inbox UI buttons; bench/memory-intel-eval.ts.

## 0.7.0 — 2026-12-01 — Milestone 8: encrypted device sync
* End-to-end encrypted sync through a self-hosted relay that stores ciphertext only (`brain relay`, Dockerfile.relay).
* Device keys, vault key, recovery key and recovery authority; signed requests with replay protection.
* Version vectors, durable outbox, deterministic conflict resolution with identical conflict copies on every device.
* Pairing via QR/payload with 6-digit confirmation, revoke, rename, recovery from relay.
* `brain sync setup|pair|join|now|devices|revoke|rename|relay|recover`; background sync in `brain ui`;
  Sync & Devices screen; sync API endpoints.

## 0.6.0 — 2026-12-01 — Milestone 7: session continuity
* Resume engine with project resolution, stale-context findings, evidence-backed recommendations and context.
* Interrupted-session detection and recovery; handoffs include the session summary.
* `brain session` CLI, Sessions screen, session API endpoints; `session_recover` MCP tool (39 tools).
* Verified a real cross-provider handoff with Codex CLI.

## 0.5.0 — 2026-12-01 — Milestone 6: universal AI memory bridge
* 16 new MCP tools (38 total): memory_retrieve/related/timeline/create/unlink/consolidate, project_get/search/
  manual_search/manual_get/update_status, session_start/get/update/handoff/list.
* Streamable HTTP transport at /mcp (separate token, Host/Origin checks, body/rate/session limits, toggle).
* AI attribution on writes; speculative claims unconfirmed; duplicate/conflict-safe creates with supersede proposals.
* Session records with incremental entries; handoffs generated from them.
* Real-client verification with Codex CLI; client configs for Claude Code, Claude Desktop, Codex, Cursor, VS Code, HTTP.
* AI Connections screen rebuilt; generated tool reference (docs/MCP_TOOLS.md).

## 0.4.0 — 2026-12-01 — Milestone 5: project intelligence
* Read-only source analysis (symbols, imports, internal resolution, roles, components) for TS/JS, Python, Rust, Go, Swift.
* Manual generators: architecture (Mermaid dependency graph), API surface, development guide, history; shared writer
  with version history and user-edit protection; git-aware freshness (commits/files since verification).
* `brain project import|reindex|remove`, `brain code`, manual `--only/--reanalyze`; project dashboard UI.
* Git integration hardened: per-subcommand argument validation blocks writing forms of read commands.
* PDF text extraction and indexing (best-effort).

## 0.3.0 — 2026-12-01 — Milestone 4: hybrid retrieval and context engine
* Local semantic search (Ollama: nomic-embed-text, all-minilm) with measured calibration, incremental/cancellable
  embedding jobs, model discovery/versioning/migration, `brain model` commands and a Settings panel.
* Query syntax, exact-title/alias/entity-neighbour signals, durable-knowledge recency, contradiction flags,
  highlights, pagination, measured search/context caches, modular retrievers.
* Structure-aware chunking (code/tables/lists intact, line ranges, hierarchy, hashes); index migration v4.
* Context engine v2: interpretation, constraints, contradictions, graph expansion, per-category limits,
  include/exclude, research preset, saved custom presets, expand; editable context preview UI.
* Retrieval API v1, MCP `context_expand`, retrieval evaluation and semantic benchmarks.

## 0.2.0 — 2026-12-01 — Milestone 3: knowledge graph
* Graph workspace: Global/Project/Person/Topic brains, combinable filters with presets, search with suggestions,
  four layouts, expand/collapse/focus, context menu, keyboard navigation, list view, diagnostics, timeline, discovery.
* Graph API (`/api/graph/*`): overview, neighbourhood, scope, search, node detail, facets, discovery, timeline,
  relationship create/change/confirm/delete, device-local graph state; archive restore.
* Neuron `aliases` (used by search entity detection); relationship `created` timestamps; new relation types
  (requires, blocks, achieves, evidence_for, implemented_in).
* Performance: linear indexing (FTS rowid map + indexes), constant-time single-file updates, near-linear health
  duplicate detection, O(n) force layout. Benchmarks for 1k–25k neurons.
* Fix: a slow view could overwrite the view the user navigated to.

## 0.1.0 — 2026-12-01
Initial implementation: Markdown vault, neuron store with history/links, incremental SQLite FTS5 index, hybrid ranking,
tiered context engine, projects/tasks/handoffs, read-only git, evidence-based repository manual with freshness,
review inbox with rule extraction/dedup/conflicts/consolidation, health report, sync conflict detection/resolution,
verified backups, JSONL export, MCP server (21 tools, per-agent permissions, audit), CLI, local API, browser UI, demo vault.
