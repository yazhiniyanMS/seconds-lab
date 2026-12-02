# Project state

BrainOS: local-first personal memory OS. M1–M17 implemented; macOS app in `macos/`; web UI in `src/ui/` (vanilla JS SPA).

## UI file map
* `index.html` — shell, router (`V.<view>`), most views. `EXTRA_VIEWS` (keys.js) are merged into `V` before first route.
* `app.css` — the only design system (tokens, shell, components). `ui.js` — icons, nav, page header, dialogs, tabs.
* `help-content.js` (articles + `helpSearch`), `tour.js` (tutorial engine + tutorials), `help.js` (Help Center, checklist, welcome, Settings → Help & Learning, contextual help), `forms.js` (shared dialog), `create.js` (global Create), `records.js`, `assistant.js`, `ai-connections.js`.
* `keys.js` — shortcut registry, `prefs` (pins/recents), Quick Capture. `spotlight.js` — ⌘K. `knowledge.js` — Memories mode. `review.js` — Daily Review.
* `graph*.js`, `search*.js` — Graph and Search workspaces.

## Verification status
See NEXT_SESSION.md (last verified results) and CHANGELOG.md.
