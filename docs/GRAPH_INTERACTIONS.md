# Graph interactions

| Action | Mouse | Keyboard |
|---|---|---|
| Search / jump to node | type in the search box, click a result | `/` or Ctrl/Cmd+F, ↓ into results, Enter |
| Select | click node | arrows (picks the connected node in that direction) |
| Inspect relationship | click an edge | — |
| Expand neighbours | double-click, or Expand | `E` or Enter |
| Collapse what was expanded from a node | Collapse | `C` |
| Focus (isolate depth-N neighbourhood) | Focus | `F`; Esc exits |
| Pin / move | drag a node (pins it) | `P` toggles pin |
| Context menu | right-click a node | arrow keys inside, Enter, Esc |
| Pan / zoom | drag background / wheel | `+` `−` `0` (fit) |
| Open full page | context menu | Shift+Enter |
| Shortcuts help | — | `?` |
| Clear search / selection | — | Esc |

**Context menu:** Open details · Edit · Expand · Collapse · Focus · Add relationship · Pin/Unpin · Copy ID ·
View history · Open full page / Open document.

**Detail panel actions:** Expand, Collapse, Focus, Find related (graph search on the title), Edit (title, content,
status, importance, confidence, tags, topics, aliases; optimistic concurrency), Source (opens the Markdown file in
the vault), Archive (restorable from Discover → Archived), relationship Unlink / Confirm, Add relationship (type +
type-ahead target), version history, project link (switches to Project brain), manuals.

**Edge panel:** go to source/target, change type, confirm, delete (frontmatter edges); others explain where to edit.

**Persistence:** layout, depth, node limit, filters, hidden relationship types, zoom, last selection, presets and
pinned positions are saved per device (`~/.brainos/graph-state/<vault_id>.json`) and restored on load.
Reset clears everything except presets.
