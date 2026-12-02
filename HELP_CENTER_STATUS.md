# Help Center status (2026-12-02)

**Where:** sidebar → Help & Tutorials (`#/help`); toolbar Help (?) menu; Settings → Help & Learning; contextual “learn more” links under page headers; Spotlight (⌘K) finds “Help…” commands via the sidebar entries.

**Content:** 31 articles in 7 categories (Getting started, Knowledge, AI, Personal, Productivity, Devices, Advanced) in `src/ui/help-content.js`, written against implemented behaviour (e.g. API-key-only sign-in, “not tested on real phones” for sync, health data never sent to cloud AI). Keyboard shortcuts are generated from the live shortcut registry. Each article has an action that opens the real page and, where one exists, starts the matching tutorial.

**Search:** keyword search (title > keywords > summary > body, whole-phrase boost, stop-words removed). It is **not** an AI assistant and says so. Tested: “How do I create a memory?”, “…connect Claude?”, “…use AI?”, “…sync my devices?”, “…create a goal?” each return the right article first (`test/help.test.ts`).

**Verified:** tests for article completeness, link targets (every `go.hash` is a real page, every tutorial reference exists), search relevance, absence of claims about features that do not exist. Driven in the browser pane and the native app: Help opens from the sidebar, toolbar menu and Settings; search returns results with “Open”/“Start tutorial” actions; contextual help renders on Memories, Connect AI, Inbox, Sync, Health, Goals.
**Not verified:** every article was read for accuracy by me only; no user testing. Light-theme screenshots of the Help page were not taken.
