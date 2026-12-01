# Decisions

## D1 — Node.js 26 + TypeScript (type-stripped) core, no build step (2026-12-01)
**Why:** `node:sqlite` ships FTS5 (no native module to compile), the official MCP TypeScript SDK is first-class,
and Node runs `.ts` directly. One language across CLI, API, MCP, UI.
**Alternatives:** Rust core (best performance, slower iteration; Tauri wrapper can call it later); Python (MCP SDK
fine, packaging for desktop weaker). **Consequence:** requires Node ≥ 24; heavy compute (ANN, PDF parsing) may move to Rust later.

## D2 — Desktop UI served locally to the browser first; Tauri shell later (2026-12-01)
**Why:** delivers every screen now with zero toolchain risk; the same `/api` becomes the Tauri backend.
**Alternative:** Tauri + React immediately (spec default). Deferred, not rejected: adds Rust/WebView build and signing work
before the engine is proven. **Consequence:** no native window/menu/tray yet; tracked in ROADMAP.

## D3 — Files are the source of truth; SQLite index is per-device and disposable
**Why:** portability, sync-safety (never sync a live SQLite DB), app-independence. **Consequence:** startup does an
incremental scan; very large vaults (>100k files) need the watcher to stay fast.

## D4 — Neurons are individual Markdown files
**Why:** individually addressable, diffable, sync-friendly, editable anywhere. **Alternative:** one JSONL/YAML store
(fewer files, but conflicts touch everything). **Consequence:** many small files; fine for sync tools.

## D5 — Semantic search optional via local Ollama; disabled by default and reported as disabled
**Why:** no bundled model, no external API, no pretending. Keyword+graph+metadata ranking is the baseline that
must work alone. **Alternatives:** bundled ONNX runtime (adds ~100MB + native deps) — revisit with Tauri.

## D6 — Agent writes default to "propose"
**Why:** "never invent memories"; a human approves. Trusted agents can be granted `direct` per project.
Handoffs are always allowed for agents with any project write capability (they are session records, not facts).

## D7 — Rules-based extraction only (no LLM) in this milestone
**Why:** works offline; conservative patterns; every candidate cites file:line. LLM extraction is a pluggable later step.

## D8 — Manuals are generated only from cited evidence
The generator emits only facts read from files (manifests, README, file listing, git log) and records each source's
SHA-256. Freshness = re-hash sources. User-edited manuals (body hash mismatch) receive regeneration as a proposal.
