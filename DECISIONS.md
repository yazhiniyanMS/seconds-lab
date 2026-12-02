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

## D9 — Index migrations may discard derived data (2026-12-01)
Migration v3 clears and rebuilds the index (FTS rowid map). Safe because the index is derived from the vault and
rebuilt automatically on the next open. **Consequence:** first open after upgrade does a full scan.

## D10 — Graph UI state is device-local, never in the vault (2026-12-01)
Layout, zoom, filters, presets and pinned positions live in `~/.brainos/graph-state/<vault_id>.json`. Positions are
view state, not knowledge; keeping them out of the vault avoids sync churn. **Alternative:** syncing presets via
`system/` — revisit if users want presets on all devices.

## D11 — Canvas 2D renderer, no graph library (2026-12-01)
See docs/GRAPH_RENDERING.md. Measured 5k nodes at ~4 ms draw. No dependency added. WebGL deferred until a real need
for >10k simultaneous nodes exists.

## D12 — Relationships live on the source neuron; edges from text/fields are read-only in the graph (2026-12-01)
Keeps each neuron file self-contained and versioned. Wikilink/field edges are edited by editing the text/field.

## D13 — Discovery is deterministic (2026-12-01)
All discovery items come from graph queries with visible evidence; text-mention link suggestions are labelled
"suggestion". No model-generated insights.

## D14 — Local embeddings via Ollama, calibrated per model (2026-12-01)
Ollama gives offline, cross-platform (Metal/CPU) embeddings without native addons in this app. Similarity thresholds are
measured per model (bench/calibrate.ts), not guessed — the first guessed values made hybrid precision drop to 0.32.
In-process ONNX remains a possible second provider.

## D15 — Brute-force vector scan in memory (2026-12-01)
26 ms at 25k × 768 dims; 107 ms at 100k. Simpler and exact; an ANN index is deferred until vaults exceed ~100k items.

## D16 — Token counts are documented estimates (2026-12-01)
No model tokenizer is bundled; packages state the estimator. Budgets are enforced on the estimate with a 10% fill margin.

## D17 — Durable knowledge does not decay (2026-12-01)
Decisions, preferences, constraints, concepts, lessons etc. keep recency ≥ 0.8 so old architectural decisions stay
retrievable; tasks/observations/events/handoffs decay with a 45-day half-life.

## D18 — Line-based source parsers instead of tree-sitter (2026-12-01)
Dependency-free, fast (~95 ms for 124 files), good enough for symbols/imports with exact lines. Limitations documented
(docs/PROJECT_INTELLIGENCE.md). Tree-sitter (WASM) is the upgrade path if precision becomes a problem.

## D19 — Git read access is validated per argument, not only per subcommand (2026-12-01)
`branch`, `tag`, `remote`, and `--output` have writing forms; the wrapper only permits listing/reading forms.

## D20 — PDF text via a minimal built-in extractor (2026-12-01)
No external dependency; handles common text PDFs; CID fonts and scans are reported as having no extractable text.

## D21 — MCP over Streamable HTTP uses its own token (2026-12-01)
Agents get a token that is distinct from the UI token, so revoking/rotating one does not affect the other.

## D22 — Never overwrite on conflict; supersede only on user approval (2026-12-01)
Agent writes that contradict an active fact are stored as proposed with a contradicts link; the user chooses.

## D23 — Verification claims are explicit and evidence-based (2026-12-01)
`VERIFIED_CLIENTS` lists only clients actually exercised (Codex CLI, SDK). Claude Code is documented but marked
unverified because its CLI was not logged in on this machine.

## D24 — Encrypted sync goes through a self-hosted relay; trust root is the recovery key (2026-12-01)
Devices sync through a relay that holds only ciphertext and public keys. The first device is enrolled by a recovery
authority key derived from the recovery key, and each later device by an already-enrolled device after a SAS check, so
neither the relay nor the network can add a device. Concurrent edits resolve deterministically (higher content hash
wins, loser kept as a conflict copy named from its own metadata) so all devices converge without coordination.
LAN discovery and key rotation are deferred.

## D25 — Model-extracted memories must quote their source (2026-12-01)
A local chat model may propose memories only with an exact quote from the note; the quote is located in the source
(whitespace/case-insensitive) and becomes the evidence line. Unlocatable quotes are dropped. Model output is
`inferred`, confidence 0.6, and always goes through the inbox. Semantic link floors are measured per model and set
for precision, because every suggestion costs the user a review.

## D26 — Ship compiled JavaScript; keep running sources in development (2026-12-01)
Node refuses to strip TypeScript types inside `node_modules`, so the "no build step" design could not be installed as a
package (found by installing the packed tarball). `npm pack` now compiles `src/` to `dist/` (`rewriteRelativeImportExtensions`)
and copies UI assets; `bin/brain.js` prefers `src/` when present so development stays build-free. CI installs the
packed tarball on every push. Alternative considered: a bundler — rejected as an extra dependency for no gain.

## D27 — No desktop shell or signed installers in M10 (2026-12-01)
The app is a local server plus the system browser (`brain start` opens it). A Tauri/Electron shell would need a bundled
Node runtime (sidecar) and code-signing/notarisation certificates that only the owner can provide; an unsigned app is
blocked or warned about by macOS and Windows. Releases are an npm tarball on GitHub Releases with SHA256SUMS. Revisit
when the owner provides signing identities. Consequence: users need Node ≥ 24 installed.

## D28 — Sync state lives outside the disposable index (2026-12-01)
`sync.db` (FULL synchronous) holds version vectors and the unsent-change outbox; `index.db` stays fully rebuildable and
is rebuilt automatically when corrupt. Migration from 0.7 moves rows on first use.

## D29 — Android client: protocol core without Android APIs, verified against the desktop (2026-12-01)
The phone reimplements the sync protocol in Kotlin (`core/`) using BouncyCastle's lightweight API (identical on all
Android versions and on the JVM) so it can be tested on the JVM against vectors produced by the desktop code and
end-to-end against a live relay and desktop. The phone stores the replica as plain files and never edits existing vault
files; captures are new files in `inbox/raw/` that become proposals on the desktop, which keeps conflict handling
trivial and preserves "agents/devices propose, the user approves". Secrets are wrapped with an Android Keystore key.
Alternatives: Flutter/React Native (rejected: a second runtime for little gain), a shared Rust core (rejected for now:
the protocol is small and the Node implementation is the reference).

## D30 — Native macOS app = SwiftUI shell + bundled engine + system Node (2026-12-02)
The app embeds the compiled engine and production dependencies and runs it as a supervised child (loopback, preferring
7878), with a parent-PID watchdog so it never orphans. It uses the Node already on the Mac: Homebrew's node is not
relocatable, and bundling a separate runtime would add ~100 MB and an update burden. The UI stays the web UI inside
WKWebView (one UI to maintain), with native menus, dialogs, menu bar and login item. Ad-hoc signed; Developer ID and
notarisation are required only for distribution to other Macs (owner certificates; see D27).

## D31 — Integration surface is /v1 over the tool layer; extensions only get /v1 (2026-12-02)
`/v1` is the only public HTTP API (scoped keys, same permission/attribution/audit as MCP). Browser extension origins are
allowed on `/v1` alone; `/api` stays internal and same-origin. Consequence: one permission model to audit.

## D32 — iOS built without an Xcode project; signed builds are the owner's step (2026-12-02)
`ios/build-sim.sh` compiles the app with swiftc against the simulator SDK and assembles the bundle, so the app can be
built, run and tested without a hand-maintained `.xcodeproj`. Device/App Store builds need the owner's signing identity
and an Xcode project; sources and the protocol package are structured for that. Secrets use the Keychain, falling back to
a complete-file-protection file only when a developer build lacks keychain entitlements.



## 2026-12-02 — UI/product sprint decisions
* **Device-local preferences.** Pins, recents, search history, review state, overview layout and drafts live in `/api/ui-state`
  (`~/.brainos/ui-state/<vault>.json`, 64 KB cap), not in the vault: they are per-device conveniences and must never create
  sync conflicts or leak into agents. Trade-off: they do not follow the user to other devices.
* **Capture goes through the Memory Inbox.** `POST /api/capture` creates a proposal (or, for a one-line task with a project,
  appends to TASKS.md). Nothing becomes a memory without the review step; captures are attributed `via: quick capture`.
* **Import never writes memories directly.** Markdown/text go to `inbox/raw` (never overwriting), JSON/CSV rows become proposals; duplicates
  (≥ 0.8 similarity or repeated in the file) are skipped by default and always reported.
* **No autosave of vault edits.** Only New-memory draft recovery (local). Editing an existing memory already uses optimistic concurrency;
  silent autosave could hide conflicts.
* **Views outside index.html** register in `EXTRA_VIEWS` (keys.js) and are merged into the router table before the first route.
* **Shortcut registry** (`registerKey`) rejects duplicate combos; the Settings reference is generated from it.
