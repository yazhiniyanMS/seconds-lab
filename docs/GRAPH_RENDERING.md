# Graph rendering

## Decision: Canvas 2D with spatial indexing (not SVG, not WebGL yet)
* **SVG** creates one DOM node per element; beyond ~1–2k elements, layout and hit-testing get slow and memory grows.
* **WebGL** scales to 100k+ points but adds a large dependency (or a lot of custom shader code), complicates text
  labels, accessibility and hit-testing.
* **Canvas 2D** draws 5,000 nodes + 3,000 edges in ~4 ms (measured, PERFORMANCE.md), needs no dependency, and
  supports custom shapes, dash patterns and labels. The product deliberately never shows "the whole brain"
  (views are capped at 300 by default, 5,000 max), so Canvas is sufficient.
  WebGL remains an option if a use case for >10k simultaneous nodes appears.

## Pipeline per frame (src/ui/graph.js)
1. Visible set = loaded nodes minus focus-mode/type hiding (`GraphModel.visible`).
2. Force tick if the simulation is active (`forceTick`): grid-based repulsion over 3×3 cells, crowded cells sampled
   with compensating weight, springs on edges, weak gravity. O(n) per tick. Alpha decays; stops after ≤600 ticks.
3. World → screen transform; **viewport culling** (nodes and edges entirely off-screen are skipped).
4. Spatial grid index of drawn nodes for O(1) hover/click hit-testing.
5. Edges (style by relationship, arrows when zoomed in), nodes (shape by type category), state rings.
6. Labels by priority (selected > hover > search match > neighbour > importance), shown by zoom level or always
   when ≤ 60 nodes are drawn, placed greedily on an occupancy grid so they never overlap.
Frames are drawn only when something changed or the simulation is moving.

## Layouts (src/ui/graph-core.js)
* **Force**: stable: existing nodes keep positions on expansion; new nodes start near the node that introduced them
  and have higher mobility (`settle`) than established ones.
* **Radial**: rings by hop distance from the selected node (or hub); ordered by parent angle.
* **Hierarchical**: BFS layers top-down, ordered by parent position to reduce crossings.
* **Clustered**: groups by project (else type) on a grid, members on a phyllotaxis spiral by importance.
Non-force layouts animate to target positions (no continuous motion). Dragging pins a node; Re-layout unpins all.

## Visual encoding
Shape = type category (○ person, ■ project/organisation, ◆ decision, ▲ goal/milestone, ▼ problem, ⬡ solution/lesson,
small ○ event/place, ▯ document); muted per-category colour is secondary. Size = importance + √degree.
States: selected (light ring), hover (grey ring), search match (accent ring), proposed/inactive (dashed outline),
superseded/archived/expired (faded), pinned (corner mark), filtered (dimmed when a search is active).
Edge styles: depends_on/requires/part_of solid + arrow; supports/evidence_for green; contradicts red dashed;
blocks amber dashed; supersedes/replaces dotted; derived_from/learned_from fine dots; references thin; proposed dashed.

## Limitations
* No WebGL: practical ceiling ~5–10k drawn nodes at interactive rates on a laptop.
* Labels are not drawn for very large zoomed-out views (by design).
* Force layout of 5k nodes is readable as a density map, not as structure; use scoped views or filters.
