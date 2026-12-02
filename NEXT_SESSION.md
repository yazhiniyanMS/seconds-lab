# Next session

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
