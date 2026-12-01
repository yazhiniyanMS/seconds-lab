# Android companion (Milestone 11)

Source: `android/` (Kotlin, Jetpack Compose, minSdk 29, target/compile SDK 37). Package `app.brainos.android`.

## What it does
* **Pairing** — scan the QR from Sync & Devices → Add a device (Google code scanner), or paste the pairing text.
  The phone shows the 6-digit confirmation code; you approve on the computer only if both match.
* **Capture** — type, dictate (system speech recognizer) or read text from a photo or image (ML Kit on-device
  text recognition, bundled model, works offline). Saved as a new file in `inbox/raw/`; the desktop turns it into
  reviewable proposals. The phone never edits existing vault files.
* **Search** — offline full-text search (SQLite FTS4) over the synced vault.
* **Projects** — status, open tasks from every `TASKS.md`, recent session handoffs; any note opens in a reader.
* **Sync** — end-to-end encrypted, same protocol as the desktop; background sync about every 15 minutes when online
  (WorkManager, retries with backoff when offline) and right after a capture; "Sync now"; remove the vault from the phone.

## Architecture
| Layer | Files | Notes |
|---|---|---|
| Protocol (no Android APIs) | `core/Crypto.kt`, `core/Sync.kt` | Port of `src/sync/{crypto,engine,pairing,client}.ts`. BouncyCastle lightweight Ed25519/X25519/HKDF; JCA AES-GCM. Replica = plain files + `sync-state.json` (atomic writes). Signer keys verified through the enrollment chain back to the recovery authority. |
| Android data | `data/Library.kt`, `data/AppState.kt` | Secrets (device keys, vault key) encrypted by a non-exportable Android Keystore AES key. FTS4 index rebuilt after each sync. One lock serialises replica changes. |
| UI | `ui/BrainApp.kt`, `MainActivity.kt` | Compose, graphite + muted-mint theme in dark and light; headings marked for TalkBack. |

Security: cleartext HTTP is allowed only to `10.0.2.2`, `127.0.0.1` and `localhost` (network security config), and the
client additionally refuses `http://` relays outside local/private addresses. `allowBackup=false` so keys and the
replica are not copied into cloud backups.

## Build and test
```bash
cd android && ./gradlew :app:assembleDebug
```
```bash
cd android && ./gradlew :app:testDebugUnitTest
```
```bash
node scripts/android-e2e.ts
```
Needs the Android SDK (platform 37, build-tools 36) and a JDK (Android Studio's bundled JBR works:
`JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"`). Compose BOM is 2026.09.00 because
2026.11 requires platform 37.1, which is not installed here.

## Verification status (2026-12-01)
* **Verified:** 8 unit tests reproduce the desktop's signatures, shared secrets, confirmation codes, subkeys, blob ids,
  sealed boxes and conflict names byte for byte (`scripts/android-vectors.ts`). Live end-to-end against a real relay
  and a real desktop vault (`scripts/android-e2e.ts`): pairing with matching codes, all 48 files identical to the
  desktop, phone capture arriving on the desktop, desktop edit arriving after the client restarts.
* **Built, not run:** the APK (`assembleDebug`) builds. On this Mac's API 37 emulator **no sideloaded app can be
  launched** (`START_CLASS_NOT_FOUND`, activities not resolvable) — including another, previously working app — after
  a reboot and with target SDK 36, so the UI, QR scanning, voice, OCR, Keystore and WorkManager paths have **not been
  exercised on a device**. Next step: wipe the AVD (destroys its data) or use a physical phone.
* Not done: release signing, Play Store listing, OCR language packs beyond Latin script, sharing into the app from
  other apps (share sheet), widgets.
