# Next session

## Current objective
**Milestone 11 — Android companion** (pairing, capture, voice, OCR, search, projects, sessions, tasks, offline).

## Current status
M1–M10 complete (STATUS.md); 170/170 tests. 0.10.0 is installable from a GitHub release tarball; CI runs on Linux and
macOS with Node 24/26. Desktop installers are deferred until signing certificates exist (DECISIONS.md D27).

## Last completed step
Milestone 10 committed and pushed; CI result recorded in STATUS.md.

## Immediate next actions
1. Check for an Android toolchain (`sdkmanager`, `ANDROID_HOME`, JDK 17+). If absent, installing it is a large
   download — record it as the blocker and ask the owner before installing.
2. Architecture: Kotlin + Jetpack Compose, local SQLite (Room) cache, the existing relay protocol
   (Ed25519/X25519/AES-GCM via Tink or libsodium), pairing by scanning the QR payload (`brainos-pair:v1:…`).
3. Port the sync client protocol (docs/SYNC_ARCHITECTURE.md) and test it against `brain relay` with a desktop device.
4. Capture → proposals in the vault inbox (never direct writes), search over the synced vault.

## Commands
```bash
npm test
```
```bash
npm pack
```

## Owner input required
Android SDK install (large download) if not present; a physical Android device for real testing; signing certificates
for desktop installers (M10 follow-up).
