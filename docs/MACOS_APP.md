# macOS app

A native SwiftUI app (`macos/`) that bundles the BrainOS engine and shows the UI in a WebKit view.
Build and install on this Mac: `macos/build-app.sh` → `/Applications/BrainOS.app` (falls back to `~/Applications`).

* **First launch** creates `~/BrainVault` (or uses your configured vault). The engine (`brain start`) runs as a
  supervised child process on `127.0.0.1:7878` (or any free port), restarts up to 3 times if it crashes, and exits with
  the app — even if the app is killed (parent-PID watchdog).
* **Native**: menu bar item (brain icon + today's next-action count, next actions, inbox count, *Sync Now*, *Open at
  Login*), ⌘N New Memory, ⌘F Search, ⌘1–6 sections, ⌘R reload, native confirm/prompt dialogs, external links open in your
  browser, keeps syncing in the menu bar when the window is closed.
* **Requirements**: macOS 14+, Node.js ≥ 24 installed (Homebrew, nodejs.org or nvm; the app looks in the usual places and in your
  login shell's PATH). Homebrew's node cannot be copied into the bundle portably, so it is a prerequisite, not bundled.
* **Signing**: ad-hoc signed (`codesign -s -`), which runs on the Mac that built it. Distributing it to other Macs needs
  an Apple Developer ID certificate and notarisation (not available here; DECISIONS.md D27).
* **Uninstall**: delete `/Applications/BrainOS.app`. Your vault (`~/BrainVault`) and `~/.brainos` are untouched.
* Verified here: build, install, launch, engine start, vault creation, UI rendering, native menu → page navigation.
  Not verified: login item across a reboot, notarised distribution, macOS versions other than 27.
