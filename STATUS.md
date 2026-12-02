# Status — 2026-12-01

**Completed milestones (gates met, verified):** M1 Vault, M2 Neuron engine, M3 Knowledge graph & UI, M4 Hybrid retrieval,
semantic search & context engine, M5 Project intelligence & evidence-based manuals, M6 Universal AI memory bridge (MCP), M7 Session continuity, M8 Encrypted device sync, M9 Memory intelligence, **M10 Hardening & release** (installable package; desktop installers deferred, D27).
**In progress:** M11 Android companion — protocol verified live against the desktop; app built but not yet run on a device (emulator blocker, docs/ANDROID.md).
**Done after M11:** M12 Integrations (docs/INTEGRATIONS.md), M13 Personal intelligence (docs/PERSONAL_INTELLIGENCE.md).
**Done:** M15 browser extension (docs/BROWSER_EXTENSION.md), M16 self-hosting (docs/SELF_HOSTING.md), M17 developer platform (docs/DEVELOPER_GUIDE.md, COMPATIBILITY.md); macOS app installed (docs/MACOS_APP.md).
**M14 iOS companion** done for the simulator (docs/IOS.md). **All milestones M1–M17 now have an implementation**; open items are listed per milestone in ROADMAP.md.

## Milestone 11 — status (partial)
* Verified: Kotlin port of the sync protocol matches the desktop byte for byte (8 vector tests) and interoperates live
  (scripts/android-e2e.ts: pairing with matching codes, 48 identical files, phone capture → desktop, desktop edit →
  restarted phone).
* Built, not run: Compose app (pair/scan, capture with voice and on-device OCR, offline search, projects/tasks/handoffs,
  sync with WorkManager, Keystore-wrapped keys). The local API 37 emulator refuses to launch any sideloaded app
  (START_CLASS_NOT_FOUND, also for another app), so no on-device run yet.

## Milestone 10 — what works (verified)
* Install: `npm install -g <release tarball>` → `brain start` creates the vault and opens the app; `--example` data;
  verified by installing the packed tarball into a clean prefix on this Mac. CI green on Linux + macOS × Node 24 + 26
  (170 tests + tarball install). Release v0.10.0 published by the workflow; installing it from the GitHub URL and the
  SHA256SUMS check both verified.
* Integrity: corrupt index auto-rebuilt (old file kept); sync state split into `sync.db`; `brain doctor [--fix]`;
  SIGKILL mid-write test leaves only complete notes.
* Security audit (docs/SECURITY_AUDIT.md): relay vault-id squatting fixed, registration token, retryable setup.
* UI: New memory screen, empty-vault onboarding, graphite + mint theme (dark/light, accent presets), accessibility
  audit with 0 findings on 15 screens.
* Not done: signed desktop installers / app shell (needs owner certificates), encryption at rest, screen-reader
  end-to-end test, Windows.

## Milestone 9 — what works (verified)
* Optional local-model extraction (Ollama chat model) with verbatim-quote verification; rules always run; model
  errors reported, never fatal. Real run with qwen2.5:1.5b: recall 0.9 on labelled notes, 1 extra, 1 invented quote dropped.
* Relationship suggestions (mentions, embeddings with measured floors, IDF lexical overlap), contradiction →
  supersede proposals (reject keeps both), near-linear consolidation. All are reviewable proposals, never re-proposed.
* `brain model extractor`, `brain inbox process --llm`, `brain inbox suggest`; Memory Inbox buttons; API endpoints.

## Milestone 8 — what works (verified)
* Device identity (Ed25519/X25519), vault key + HKDF subkeys, AES-256-GCM, recovery key (scrypt) with a recovery
  authority as trust root; device registry stored in the vault.
* Version vectors per file, durable outbox, signed requests with replay protection, relay storing ciphertext only
  (`brain relay`, Dockerfile.relay), deterministic concurrent-edit resolution with identical conflict copies everywhere.
* Pairing by QR/payload + 6-digit SAS, revoke, rename, recovery from relay with the recovery key.
* Background sync in `brain ui` (on change + every 60 s, backoff when offline); Sync & Devices screen.
* Verified: 9 multi-installation tests (separate key stores, child process joiner); manual run on this machine —
  CLI setup/now/devices, UI QR pairing with matching SAS (second installation), watcher-triggered push pulled by the
  second device. **Not verified:** two physical devices, a real network/HTTPS relay. Not implemented: LAN discovery,
  vault key rotation after revocation.

## Milestone 7 — what works (verified)
* Resume engine: project resolution from free text (ambiguity reported), latest handoff, changes since handoff,
  stale-context findings, evidence-backed recommendations, context package (MCP, CLI, API, Sessions screen).
* Interrupted-session detection and recovery into marked handoffs from recorded entries only.
* `brain session` commands; Sessions screen with timeline, resume panel, end/recover.
* Real cross-provider handoff: Codex CLI resumed another agent's work from the vault alone and handed off.

## Milestone 6 — what works (verified)
* 38 MCP tools (retrieval, relationships, timeline, attributed/conflict-safe writes, consolidation proposals, project
  intelligence, sessions) on the canonical Brain; stdio and Streamable HTTP (token, Host/Origin, limits, sessions).
* Attribution (provider/model/session/origin/evidence) stored in provenance; inferred/generated → unconfirmed.
* Duplicates return the existing memory; conflicts keep the existing fact, store the new claim as proposed with a
  contradicts link and queue a supersede proposal.
* **Verified with a real client: Codex CLI 0.172.0** retrieved memories, project context and created an attributed
  memory that appeared in the vault, search and audit log. Claude Code not verified (not logged in here).
* AI Connections screen: transports, HTTP toggle/token, verified vs unverified clients, capabilities, permissions,
  copyable configs for 6 clients, real activity only.

## Milestone 5 — what works (verified)
* Read-only repository analysis (TS/JS, Python, Rust, Go, Swift symbols/imports/resolution; roles; components) in
  derived tables; no code execution (tested with a postinstall booby-trap); hardened git argument validation.
* Five evidence-based manual generators (overview, architecture with Mermaid dependency graph, API surface,
  development guide, history with sessions↔commits); every citation verified to point at a real line.
* Freshness with git intelligence (commits and files changed since verification); version history; user-edited
  manuals get proposals.
* Project import/reindex/remove (CLI, API, UI), code summary + symbol search, project dashboard.
* PDF text extraction (best-effort, dependency-free) and indexing as derived documents.
* Verified in the browser: importing this repository via the UI (126 files, 5 fresh manuals, code panel).

## Milestone 4 — what works (verified)
* Real local semantic search: nomic-embed-text and all-minilm via Ollama (downloaded with owner approval), measured
  calibration, incremental/resumable/cancellable embedding with progress, model versioning and migration, model
  discovery, explicit `brain model pull`, UI model panel, background re-embedding in `brain ui`/`watch`.
* Hybrid ranking with exact-title, alias, entity-neighbour, graph, durable-vs-transient recency, contradiction flags;
  modular retrievers (`mode`, `disable`); failure of the semantic runtime degrades to keyword results.
* Query syntax (phrases, prefix*, -exclude, key:value filters), highlights, pagination, search history and saved searches.
* Structure-aware chunking with line ranges, hierarchy and hashes; HTML comments not indexed.
* Context engine: interpretation, constraints, contradictions, relationships, graph-aware expansion, personal-memory
  exclusion for technical tasks, per-category limits, include/exclude/categories, 6 presets + saved custom presets,
  expand with surrounding chunks; editable preview in the UI.
* Retrieval API v1 (`/api/retrieve/*`), MCP `memory_search`/`memory_context` extended, new `context_expand`.
* Evaluation (docs/RETRIEVAL_EVALUATION.md): hybrid recall@5 0.914 vs keyword 0.828; 0/4 unrelated queries return results.
* Verified in the browser: paraphrase search, context preview remove/restore/expand, model switch with background indexing.

## Milestone 3 — what works (verified)
* Graph uses persisted neurons only (`src/graph/query.ts`); edges match the index exactly (tested).
* Views: Global / Project / Person / Topic brains as filtered views of one graph.
* Combinable filters (type, relationship, status, importance, confidence, source, project, person, tag, topic, date),
  indicator, clear, saved presets, empty-state explanation.
* Canvas renderer with viewport culling, spatial hit-testing, label collision avoidance, shape-by-type encoding,
  state styling; four layouts (force, radial, hierarchical, clustered); stable expansion; pinning.
* Interactions: search with suggestions → navigate/focus/highlight, select, hover, drag, pan/zoom, expand/collapse,
  focus mode, depth 1–4, context menu, keyboard navigation, list view, diagnostics overlay.
* Detail panel: all neuron fields incl. aliases/provenance/history; edit (persists, history kept), archive, restore,
  link/unlink/confirm, change relationship type, find related, open source, project/manual navigation.
* Timeline view (created/updated/superseded/decision/milestone/link/handoff), discovery panel (evidence-based).
* Graph state persisted per device (not in the vault); reset keeps presets.
* Measured on 1k–25k neurons (docs/PERFORMANCE.md); browser rendering measured up to 5k nodes.
* Verified in the browser: search→focus, relationship creation persisted to file, project brain, discover, timeline,
  keyboard flows, context menu, filters + empty state, state restore after reload.

## Also changed in this session
* Neuron `aliases`; link `created` timestamps; extended relationship types.
* Index migrations v2/v3 (derived data is rebuilt automatically on first open).
* Indexing is now linear (was O(n²) on re-index); single-file edits are constant-time.
* Health duplicate detection is near-linear (10k neurons: 151 ms).
* UI router no longer lets a slow view overwrite a newer one.

## Test results
`npm test`: **148 tests, 148 pass, 0 skipped**. `npm run typecheck` clean.

## Known limitations
* Graph: no WebGL (practical ceiling ~5–10k drawn nodes); global overview 130 ms at 25k; discovery 480 ms at 25k.
* Browser frame rate measured only in the embedded pane (~30 fps cap there); draw time 2–4 ms.
* No screen-reader testing with real assistive tech.
* Relationship timestamps exist only for links created from now on.
* PDF extraction is best-effort (no CID/ToUnicode fonts, no OCR). Token counts are estimates, not a model tokenizer.
* Semantic scan is brute force (107 ms at 100k vectors); no ANN index.
* MCP verified with Codex CLI; Claude Code/Desktop, Cursor, VS Code configs not exercised here.
* Project lives in a temporary session folder; it is backed up on GitHub (yazhiniyanMS/seconds-lab).
