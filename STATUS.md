# Status — 2026-12-01

**Completed milestones (gates met, verified):** M1 Vault, M2 Neuron engine, **M3 Knowledge graph & UI**, M5 (repository
overview manual), M7 Session handoffs. **Partially done:** M4 (keyword/graph/metadata retrieval and context engine
work; semantic search implemented but unverified with a real model), M6 (MCP tested with the official SDK client,
not yet with Claude Code/Codex), M8 (folder-sync conflict handling; no device pairing/encrypted relay), M9 (rules-based).
**Not started:** M10–M17.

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
`npm test`: **103 tests, 103 pass** (graph backend 14, graph API 7, graph client core 9 included). `npm run typecheck` clean.

## Known limitations
* Graph: no WebGL (practical ceiling ~5–10k drawn nodes); global overview 130 ms at 25k; discovery 480 ms at 25k.
* Browser frame rate measured only in the embedded pane (~30 fps cap there); draw time 2–4 ms.
* No screen-reader testing with real assistive tech.
* Relationship timestamps exist only for links created from now on.
* Semantic search unverified (no local model installed); MCP not yet verified with Claude Code/Codex.
* Project lives in a temporary session folder; it is backed up on GitHub (yazhiniyanMS/seconds-lab).
