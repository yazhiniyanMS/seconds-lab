# Worklog

Newest first. Times are IST, 2026-12-02.

* 2026-12-02 (sprint start 07:47 IST) — Product transformation sprint (see NEXT_SESSION.md).
  * Quick capture: `POST /api/capture` (+ test/capture.test.ts), dialog on ⌘⇧N, Spotlight commands, Swift menu item.
  * Keyboard registry (`src/ui/keys.js`): single table, duplicate combos rejected; reference in Settings.
  * Pins + recents + search history (`prefs`, device-local via /api/ui-state); sidebar "Pinned", Spotlight home, Overview "Recently opened".
  * Knowledge → Memories mode (`src/ui/knowledge.js`): filters, sort, compact rows, preview, multi-select, context menu.
  * Daily Review (`src/ui/review.js`): reviewed/dismiss state in ui-state.
  * Overview: recent decisions, recent activity.

* 2026-12-02 functionality-first sprint: audit, records/tasks/AI services + UI, create menu, docs (FUNCTIONALITY_AUDIT.md etc.).

* 2026-12-02 UX simplification: nav/terminology, Help Center, tutorial engine + 7 tutorials, checklist, empty states, Basic/Advanced mode (UX_AUDIT.md).
