# Android roadmap

1. **Run it.** Install `android/app/build/outputs/apk/debug/app-debug.apk` on a physical phone (or install Android SDK cmdline-tools and create a new AVD; avoid the broken one). Verify pairing, capture, share, offline queue, interrupted sync.
2. Biometric app lock (BiometricPrompt) and screen-lock timeout.
3. Memory detail: tags, relationships/backlinks (needs reading edges from frontmatter `links`), version history from `system/history`.
4. Safe editing: write a *proposal* file instead of editing in place, or use the desktop's optimistic-concurrency rules.
5. Handoff notes: create a handoff draft in `inbox/raw` (kind `handoff`) that the desktop turns into a session record.
6. Widgets/shortcuts: a one-tap "Capture" shortcut and a small widget.
7. Release: signing config from a local keystore (never committed), privacy policy, Play listing (needs owner authorization).
