# Performance

All numbers below were **measured** in this repository; nothing is estimated. Re-run with:

```bash
node --expose-gc bench/graph-bench.ts 1000 5000 10000 25000
```

## Backend (bench/graph-bench.ts → bench/results-graph.json)
Synthetic vaults written as real Markdown files (`bench/generate.ts`: ~2.1 relationships per neuron, 30% to hub
nodes, projects and people) and indexed by the normal indexer. Times in ms.

| Neurons | Relationships | Full index | No-op rescan | Overview 300 | Overview 2500 | Nbhd d1 (hub) | Nbhd d2 | Nbhd d3 | Project brain | Filtered | Suggest | Search | Facets | Discovery | Timeline | Edit 1 neuron | Heap MB |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1000 | 2129 | 322 | 4.9 | 3.8 | 5.8 | 0.3 | 0.3 | 1 | 2.9 | 0.2 | 0.4 | 5.4 | 1.1 | 14.4 | 0.6 | 8.9 | 25 |
| 5000 | 10686 | 1634 | 26.7 | 20.2 | 26.5 | 0.8 | 1.1 | 2.7 | 3 | 1.4 | 1.8 | 7.4 | 5.5 | 58.8 | 3.2 | 8.9 | 39 |
| 10000 | 21269 | 3483 | 48.5 | 45.1 | 53.3 | 1.6 | 1.9 | 4.6 | 4.8 | 2.9 | 3.7 | 9.7 | 11.2 | 101.1 | 6.5 | 9 | 42 |
| 25000 | 53616 | 9338 | 125.2 | 130.5 | 144.6 | 3.4 | 4.4 | 6.3 | 10.6 | 8 | 9.5 | 15.3 | 29.7 | 478.9 | 17 | 9.1 | 81 |

_darwin arm64, node v26.13.0, Apple M5 Pro, 24 GB; median of 5 runs (3 for slower ops, 1 for discovery); times in ms._
Observations:
* Graph queries used by the UI (neighbourhood, project, filtered, suggest) stay ≤ 11 ms at 25k neurons.
* The global overview ranks every matching neuron in JS: 130 ms at 25k. Acceptable for an initial load; it is the
  first candidate for a SQL-side ranking if vaults grow past ~100k.
* Discovery (≈480 ms at 25k) runs only when the Discover tab is opened.
* Editing one neuron costs ~9 ms regardless of vault size (scoped link resolution).
* Full index ≈ 0.37 ms/file, linear.

## Fixed during Milestone 3 (measured before → after, 5,000 neurons)
| Problem | Before | After | Fix |
|---|---|---|---|
| Re-indexing deleted FTS rows by an unindexed column (O(n²) indexing) | 3,383 ms | 1,634 ms (linear) | `fts_rows` rowid→path map; indexes on `neurons(path)`, `lower(title)` |
| Every single-file write re-resolved all edges | O(all edges) | constant ~9 ms | resolve only the file's edges + unresolved ones |
| Discovery person→project query per person | 901 ms | 48 ms | three indexed passes |
| Force layout tick, 5k nodes (dense start) | ~850 ms/tick | ~18 ms/tick | count-scaled initial spread + sampled crowded cells |
| Health duplicate detection, 10k neurons (all pairs) | ~50M comparisons | 151 ms | candidate pairs from shared rare shingles |

## Browser rendering (measured with the built-in Diagnostics overlay, 10k-neuron vault)
Embedded Chromium pane, 1440×900 viewport, force simulation running:

| Nodes loaded | Edges drawn | Draw time / frame | Frame rate | View load (API + merge) |
|---|---|---|---|---|
| 300 | 247 | 1.7 ms | 30 fps* | 74 ms |
| 1,000 | 1,324 | ~2.0 ms | 30 fps* | ~100 ms |
| 2,500 | 3,000 (edge cap) | ~2.6 ms | 32 fps* | ~100 ms |
| 5,000 | 3,000 (edge cap) | ~3.8 ms | 32 fps* | ~100 ms |

\* The frame rate appears capped by the embedded pane's animation scheduling: draw time leaves >80% of a 60 Hz frame
free, and the force tick for 5k nodes measures ~18 ms in Node. Not yet measured in a standalone desktop browser.
JS heap reported by the page stayed under 15 MB.

## Limits and controls
Node limit (100–5,000), edge limit (default 3,000), depth ≤ 4, lazy expansion, viewport culling, label budget
(≤ 500), degree cache invalidated by index version, content fetched only for the selected node, Diagnostics overlay
(fps, draw ms, nodes/edges drawn vs loaded, labels, API ms, heap).

## Measurements — product transformation sprint (2026-12-02)
Node 26, Apple silicon laptop, vault with 2,000 memories (~30 short paragraphs each), measured in-process:

| Operation | Before | After |
|---|---|---|
| `neurons.list({limit: 500})` (Knowledge → Memories) | 1.0 ms | unchanged |
| Hybrid search, 2 words (Spotlight uses limit 8) | 25 ms first, 3 ms warm | unchanged |
| `inbox.findDuplicates` (one call) | 20 ms | unchanged (O(N) per call) |
| Import preview, 500 CSV rows | ~10 s (500 × findDuplicates) | 102 ms (`duplicateFinder` shingles memories once) |
| Import commit, 500 rows | — | 7.7 s (each proposal is a file write + index; UI shows progress state) |

The Knowledge list renders up to 500 rows without virtualization; at 500 rows the DOM stays small enough that scrolling
is not a problem, so no virtualization was added. Revisit if the list limit is raised.
