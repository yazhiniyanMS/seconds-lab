# Accessibility (graph)

Implemented:
* Canvas is focusable (`role="application"`, descriptive `aria-label`) with full keyboard operation (GRAPH_INTERACTIONS.md).
* Selection changes are announced through an `aria-live` region ("Selected X, decision, 4 loaded relationships").
* **List view** (toolbar → List): every node in view as a keyboard-navigable listbox; Enter selects it in the graph.
  This is the non-visual alternative to the canvas.
* Type is encoded by **shape** as well as colour; status by outline style; selection by ring. Colour is never the only signal.
* Context menu is a `role="menu"` with arrow-key navigation and Escape.
* Search results are a listbox reachable with ↓ and Enter.
* All controls are native buttons/inputs/selects with labels; focus outline visible on the canvas.
* Respects the app's dark palette; text contrast on panels uses the app's foreground tokens.

Not yet done / known gaps:
* No screen-reader description of graph *structure* beyond the selected node's relationships (the detail panel and list view cover it).
* No high-contrast theme or reduced-motion setting (non-force layouts already avoid continuous motion).
* Not tested with VoiceOver/NVDA end-to-end.
