# Next session

## UX simplification + help system (2026-12-02, latest) — read UX_AUDIT.md, HELP_CENTER_STATUS.md, ONBOARDING_STATUS.md, FEATURE_USABILITY_STATUS.md
Done: restructured sidebar (collapsible groups, Basic/Advanced, Pinned/Recent), plain-language names, Help & Tutorials with search, toolbar Help menu, contextual help, 7 interactive tutorials on a reusable engine, first-launch welcome, onboarding checklist from real data, Settings → Help & Learning, empty states, `/api/onboarding`, preference-write bug fix. Tests: 235 (230 pass, 0 fail, 5 skipped).
**Next:** run the remaining tutorials end-to-end in the native app and in light theme; user-test the wording; consider a per-page hide list. Native fresh-install recipe: `node bin/brain.js init /tmp/x/vault` then launch `/Applications/BrainOS.app/Contents/MacOS/BrainOS` with `BRAINOS_HOME=/tmp/x/home BRAIN_VAULT=/tmp/x/vault`.


## AI accounts + MCP agents (2026-12-02, latest)
Done: provider wizard (7 steps), real chat-based provider test, credential redaction, AI Connections reorganised into 8 tabs, MCP Agents with detect/install/real test/revoke/history and honest status, `mcp.connect` audit events. See AI_INTEGRATION_STATUS.md (bottom). **Next actions:** run a real model-driven tool call from Codex/Claude Code (needs their login) and from a real provider (key or Ollama model); then confirm `Tool call succeeded` appears for that client. Review server uses a sandbox client home: `BRAINOS_CLIENT_HOME`, `CODEX_HOME` (see /tmp/restart-ui.sh).


## Functionality-first initiative (2026-12-02) — read FUNCTIONALITY_AUDIT.md, FEATURE_STATUS.md, AI_INTEGRATION_STATUS.md, MEMORY_PIPELINE.md
Done: records service + API + UI for Goals, People, Health (personal), Learning, Research; richer tasks (due/priority/dependency/goal, edit, delete); global Create menu and dialogs; AI providers + retrieval-grounded Assistant + AI memory proposals; memory center filters (origin, archived/restore); optional automatic session capture; shared `ui.form` (keeps input on failure).
Tests: 221 (216 pass, 0 fail, 5 skipped: 2 Ollama, 3 live-provider). AI tests use local mocks and are labelled “mock:”.
**Not verified:** any real AI model/provider (none available here); the native app on the new screens (check `ANDROID_STATUS.md` for the phone). **Next actions:** run `test/ai-live.test.ts` with a real key/Ollama; AI tool-calling for goal/link updates (not built); permanent delete UX; Android screens for goals/people/health; health document attachments.

---


## Android (2026-12-02) — read ANDROID_STATUS.md / ANDROID_ARCHITECTURE.md / ANDROID_ROADMAP.md
Extended the existing M11 app (it already speaks the desktop sync protocol): Home, Knowledge, richer Capture, share-sheet intake, five-tab navigation; desktop now turns phone captures into typed proposals. APK builds and 13 JVM tests pass; **nothing has run on a device** (emulator blocker). Next action: install the debug APK on a phone and verify. Commands: `cd android && JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew :app:testDebugUnitTest :app:assembleDebug`.


## UI/product sprint — 2026-12-02 (read this first)
**Objective:** keep improving the BrainOS interface and product features; see ROADMAP "UI/product backlog".

**State at last checkpoint (all committed; `git log` shows the sprint commits):**
* Implemented and browser-verified, native-verified where noted: Quick Capture (`POST /api/capture`, ⌘⇧N dialog — native verified opening/saving),
  keyboard registry + Settings reference, pins/recents/search history (`prefs`, device-local `/api/ui-state`), Spotlight home + commands,
  Knowledge → Memories mode, Daily Review, relationship explorer + contextual Actions menus, Sessions continuity (start/checkpoint/readiness/compare),
  Memory Inbox triage workspace (batch, duplicates, related), Knowledge import (preview/commit), project Knowledge/Milestones/Activity tabs,
  Activity feed, New-memory draft recovery, Overview customization, AI Connections troubleshooting tab, adaptive toolbar "More" menu.
* Tests (last run, end of sprint): 201 tests, 199 pass, 0 fail, 2 skipped (Ollama not running). `npx tsc -p tsconfig.json` clean.
* Also added late in the sprint: Tasks screen, resizable split panes, engine-down banner with auto-reconnect, tag filter in Knowledge, richer memory edit (project/tags/privacy/confidence), appearance persisted in ui-state.
* Not verified natively: Enter/⌘↵ in Spotlight and the capture dialog (the test harness' synthetic Return only inserted a newline; Enter-to-open and ⌘↵ were verified with real key events in the browser pane), window dragging, splitter dragging,
  1920×1080 (screen is 1512×949), light theme on the new screens (light was only checked on Overview/AI Connections earlier).
* Known gaps / next actions (highest value first):
  1. Native QA of the remaining new screens in light theme and at 900×600 (Sessions detail, Inbox detail, Import, Daily Review).
  2. Autosave for *editing* an existing memory is deliberately NOT implemented (vault write needs optimistic-concurrency conflict UX);
     only New-memory draft recovery exists (device-local).
  3. "Switch workspace" (multiple vaults) is not supported by the backend; not exposed.
  4. Tasks as a first-class screen (tasks live in each project's TASKS.md; Daily Review and project tabs show them).
  5. Pins/recents are device-local (not synced); decide whether to move them into the vault.
* Commands: `npm test`; `npx tsc -p tsconfig.json`; `zsh /tmp/restart-ui.sh` (review server on :7971 against the example vault; recreate if /tmp was cleared:
  `BRAINOS_HOME=<tmp> node bin/brain.js --vault <vault> ui --port 7971`); `macos/build-app.sh` installs the native app.
* Uncommitted work: none at the time of writing (check `git status`).

---


## Current objective
All milestones M1–M17 have an implementation. Remaining work is what each milestone lists as open (ROADMAP.md); the
highest-value items need the owner or hardware:

1. **Physical devices**: install the Android APK and an iOS build on real phones and run the two-device sync test
   (docs/ANDROID.md, docs/IOS.md). The Android emulator on this Mac cannot launch sideloaded apps (owner decision:
   wipe the AVD, or use a phone).
2. **Distribution**: signed/notarised macOS app (Apple Developer ID), iOS signing + Xcode project, Android release
   keystore, extension store listings.
3. **Self-hosting verification** on a real Linux host (Docker, systemd).
4. **Browser extension** loaded in real Chrome/Firefox.
5. Vault key rotation after device revocation; LAN discovery; encryption at rest.

## Commands
```bash
npm test
```
```bash
macos/build-app.sh          # rebuild and reinstall the macOS app
```
```bash
node scripts/android-e2e.ts [ios]
```

## Owner input required
Signing identities (Apple, Android), a physical phone or permission to wipe the emulator, a Linux host for the relay.

## Personal nav + AI Connections (latest)
- Sidebar: `src/ui/nav-model.js` (pure) + in-place updates in `renderNav`; tests `test/nav.test.ts`.
- AI Connections page `src/ui/ai-connections.js`; providers `src/ai/providers.ts` (Anthropic/OpenAI/Gemini/Ollama/LM Studio/compat; Keychain "BrainOS AI"); per-task models; tests `test/ai.test.ts` (mock servers).
- Unverified: real provider accounts, Linux/Windows secret stores.
