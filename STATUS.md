# Status — 2026-12-01

**Current milestone:** M1, M2, M4 (non-semantic), M5, M6, M7 complete with gates met; M3, M8, M9 substantially done; M10 not started.

## Works today (all verified by tests unless noted)
* `brain init/use/status`, vault on disk as plain Markdown; per-device index in `~/.brainos/indexes/<vault_id>`.
* Neurons: create/get/edit/link/unlink/supersede/archive/history; validation; optimistic concurrency.
* Search: FTS5 BM25 + entity + graph + metadata ranking with reasons; unrelated queries return nothing.
* Context: 5 presets, hard budget guarantee, tiers T0–T4, dedup, omitted list, preview in UI.
* Projects: create/status/tasks/history, read-only git, handoffs, resume.
* Manuals: grounded repository overview with SHA-256 cited sources, staleness detection, user-edit protection.
* Inbox: import → rule extraction → proposals with duplicates/conflicts → approve/edit/reject; consolidation merges.
* Health, sync conflict detection/diff/resolution, watcher, verified backup/restore, JSONL export.
* MCP: 21 tools; tested over real stdio with the official SDK client (not yet with Claude Code/Codex — see NEXT_SESSION).
* Local API + browser UI with all screens; manually checked Overview, Graph, Search/Context in a browser.

## Test results
73/73 pass (`npm test`, ~4 s). `npm run typecheck` clean.

## Known limitations / remaining issues
* Semantic search: implemented (Ollama provider) but **not verified with a real model** — no model installed on this machine.
* No PDF indexing; attachments are stored but not indexed.
* No native desktop shell (Tauri); UI runs in the browser via `brain ui`.
* No timeline view; graph not perf-tested beyond small datasets.
* Real multi-device sync not tested (two-device behaviour simulated with separate indexes).
* MCP config uses `process.execPath`; a Homebrew Node upgrade changes that path — regenerate with `brain mcp config`.
* Project lives in a temporary app-created folder; move it somewhere permanent and `git` will come along.
