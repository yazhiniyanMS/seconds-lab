# Accessibility

## Whole app (M10 audit, 2026-12-01)
Automated in-browser audit of all 15 screens (unnamed buttons/links, unlabelled inputs, one `h1` per screen) plus
manual contrast calculation. Fixed: 8 unlabelled fields, missing headings on Search and Graph, toasts now announced
(`role=status` / `alert`), "Skip to content" link, visible keyboard focus ring (`:focus-visible`) where outlines had
been removed, a primary button with dark-on-dark text. Result after fixes: 0 findings on all screens.

Colour: graphite + muted-mint tokens in dark and light themes (follows the OS, or Settings → Appearance), accent
presets (mint, slate, terracotta, amber, mono). All body text and status colours are ≥ 4.5:1 on their backgrounds;
the spec's muted text (#707A72 dark, #858E86 light) was below 4.5:1 and was adjusted to #808A82 / #68716A; the light
accent to #486F58. Not yet tested with VoiceOver/NVDA end to end; no reduced-motion setting.

## Graph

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

## Interface restructure notes
* Sidebar links are real anchors with `title` tooltips when collapsed; the active item is marked `aria-current="page"`.
* Dialogs use `<dialog>` (focus trap, Esc closes, focus returns); unsaved-changes prompts use the same dialog.
* Tabs, expandable panels and code blocks are keyboard reachable; code blocks scroll internally and never widen the page.
* Layouts were audited for horizontal overflow at 1280, 1440 and 1920 px widths on all 21 routes.

## macOS redesign notes
* Spotlight is a modal `role="dialog"` with a combobox input and listbox results; ↑/↓/Enter/Esc; focus returns on close.
* Toolbar controls have labels/tooltips; the inspector toggle exposes `aria-pressed`. Reduced motion disables all transitions.
* Light-mode muted text is #6E6E73 (≥ 4.5:1 on white), a deliberate deviation from the #8E8E93 in the design brief.
