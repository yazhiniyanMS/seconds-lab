# Android architecture (as built, 2026-12-02)

One module (`android/app`, package `app.brainos.android`), Kotlin + Jetpack Compose + Material 3 with the BrainOS graphite/mint tokens (no gradients).
It is a **client of the existing desktop sync protocol**; it does not have its own knowledge database format.

| Layer | Files | Role |
|---|---|---|
| Protocol (no Android APIs) | `core/Crypto.kt`, `core/Sync.kt` | Byte-compatible port of `src/sync/*` (Ed25519/X25519/HKDF, sealed boxes, record-level encrypted sync, conflict copies). Verified by 8 vector tests and a live relay test. |
| Capture format | `core/CaptureFormat.kt` | Pure Kotlin. Writes `inbox/raw/*.md` with frontmatter (`source: phone`, `captured_via`, `kind`, `project`, `tags`, `url`). The desktop reads it in `src/inbox/inbox.ts` (`ingestPhoneCapture`): one typed proposal per capture. Also parses text shared from other apps. |
| Data | `data/Library.kt`, `data/AppState.kt` | Replica of the vault as plain files; derived FTS4 index (rebuilt from files, never synced). Secrets (device keys, vault key) are encrypted by a non-exportable Android Keystore AES key. |
| UI | `ui/BrainApp.kt`, `MainActivity.kt` | Bottom navigation: Home, Search, Capture, Knowledge, Projects; Settings (sync, remove vault) from Home. |
| Background | `data/AppState.kt` (`SyncWorker`) | WorkManager periodic sync (~15 min) plus immediate sync after a capture; retry with backoff. |

## Decisions
* **No Room.** The vault is Markdown files; a second structured store would be a second source of truth. The SQLite FTS4 index is derived and disposable.
* **Local first.** A capture is written to the local replica *before* any network call, so a failed request never loses it. Sync state is shown in plain words (saved on this phone / waiting to upload / failed / synced).
* **Share sheet.** `ACTION_SEND text/plain` opens Capture with a draft. Nothing is saved or uploaded until the user taps Save.
* **The phone proposes, the desktop decides.** Captures become Memory Inbox proposals; the phone never edits existing vault files.
* **Single module.** Splitting into the suggested modules was not done: at ~1,300 lines it would add build complexity without benefit.
