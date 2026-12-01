# Next session

## Current objective
**Finish Milestone 11 — run the Android app on a device**, then M12.

## Current status
M1–M10 complete; v0.10.0 released. M11: protocol port verified (vectors + live E2E with desktop and relay); the
Compose app builds (`android/app/build/outputs/apk/debug/app-debug.apk`) but has not run on a device: the local API 37
emulator (Medium_Phone_API_37.0) refuses to launch any sideloaded app with START_CLASS_NOT_FOUND, including another
previously working app, even after a reboot (docs/ANDROID.md).

## Immediate next actions
1. Owner decision: wipe the emulator's data (`emulator -avd Medium_Phone_API_37.0 -wipe-data`, deletes the apps and
   data installed on it) or connect a physical phone with USB debugging.
2. Install the APK, `adb reverse tcp:7951 tcp:7951`, pair against a desktop (`brain relay --port 7951`,
   `brain sync setup http://127.0.0.1:7951`, Sync & Devices → Add a device), paste the pairing text, compare codes.
3. Exercise capture (typed/voice/photo), search, projects, sync now, background sync, remove vault; fix what breaks.
4. Release signing config (keystore from the owner) and a GitHub release asset for the APK.

## Commands
```bash
cd android && ./gradlew :app:testDebugUnitTest
```
```bash
node scripts/android-e2e.ts
```

## Owner input required
Permission to wipe the emulator, or a physical Android device; a signing keystore for release builds.
