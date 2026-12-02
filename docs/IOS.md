# iOS companion (Milestone 14)

`ios/` — SwiftUI app + `BrainSyncKit`, a dependency-free Swift package (CryptoKit + URLSession) that speaks the same
encrypted sync protocol as the desktop and the Android client (docs/SYNC_ARCHITECTURE.md, docs/ENCRYPTION.md).

## What it does
* **Pairing**: scan the QR (VisionKit, on devices that support it) or paste the pairing text, compare the 6-digit code,
  approve on the computer.
* **Capture**: type (the keyboard's microphone dictates), pick an image or take a photo and read its text on-device
  (Vision) — saved as a new file in `inbox/raw`; the desktop turns it into reviewable proposals. The app never edits
  existing vault files.
* **Search** (SQLite FTS5, offline), **Projects** (status, open tasks, session handoffs), note reader, **Sync**
  (now / status / remove vault from this phone).
* Keys: iOS Keychain (this device only). Graphite + muted-mint look, light and dark.

## Build and run
```bash
cd ios && swift test                       # 6 desktop-interop vector tests
```
```bash
node scripts/android-e2e.ts ios            # live: real relay + desktop vault + the Swift client
```
```bash
ios/build-sim.sh "iPhone 18 Pro"           # build with swiftc, install and launch on a simulator
```
`build-sim.sh` builds without an Xcode project. A **device or App Store build** needs an Xcode project and your Apple
team's signing identity (not available here); the sources and `BrainSyncKit` are ready for that.

## Verification status (2026-12-02)
* **Verified:** 6 vector tests (Ed25519/X25519/HKDF/AES-GCM/SAS/blob ids/conflict names match the desktop byte for byte).
  Live end-to-end with a real relay and desktop vault: pairing with matching codes, 48 identical files, phone capture
  → desktop, desktop edit → restarted client. **On the iPhone 18 Pro simulator**: pairing through the real UI (phone and
  desktop showed the same code 039 217), vault download, Capture → file on the desktop, Recent captures list.
* **Found by running it:** an infinite recursion when the Keychain refuses to store keys (fixed; the app now reports the
  failure, and an unsigned developer build falls back to a file with complete data protection — a signed build uses
  the Keychain).
* **Not tested:** physical iPhone, QR scanning, camera, photo OCR, Keychain with real signing, VoiceOver, background
  refresh. Not built: share extension, widgets, Shortcuts, background sync.
