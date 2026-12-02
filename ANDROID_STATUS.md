# Android status — 2026-12-02

**Built and verified by machine**
* Debug APK builds (`cd android && ./gradlew :app:assembleDebug`, ~84 MB with bundled ML Kit text model).
* 13 JVM unit tests pass: 8 desktop-compatibility vectors, 2 live-relay tests, 5 capture-format tests (`:app:testDebugUnitTest`).
* Desktop side: `test/capture.test.ts` proves a phone-format file in `inbox/raw` becomes one typed proposal (kind → type, project, tags).
* Earlier (2026-12-01): live end-to-end pairing and sync against a real relay and desktop vault.

**New this session (compiled, not run on a device):** Home, Knowledge (type filter), Capture with kind/tags/project/link, share-sheet intake, five-tab navigation, plain-language sync state.

**Not verified — be explicit:** the UI has never run on an emulator or phone. This Mac has one AVD (API 37) that cannot launch sideloaded apps (`START_CLASS_NOT_FOUND`), and no `cmdline-tools`/`avdmanager` to create another. Tablet/landscape/dark-mode screenshots, TalkBack, QR pairing, voice, OCR, Keystore and WorkManager on a device are therefore unverified.

**Not implemented:** biometric app lock, widgets, app shortcuts, notifications, deep links, document import, photo attachments (OCR text only), Room, memory editing/version history on the phone, semantic search, favorites, backlinks/related, handoff creation, device revocation UI (revocation is done on the desktop), release signing, Play Store.
