# Android privacy

* Everything you capture is stored on the phone first. It leaves the phone only through sync with *your* vault's relay, end-to-end encrypted with keys kept in the Android Keystore; the relay stores ciphertext only.
* Text shared from other apps is shown as a draft and is **not** saved or uploaded until you press Save.
* Permissions: `INTERNET` only. Camera, speech and photo picking use system pickers/intents, so the app holds no camera or microphone permission.
* Backups: `allowBackup=false`; keys and the vault copy are not copied to cloud backups. "Remove vault from this phone" deletes the copy and key.
* No analytics, no advertising identifiers, no third-party servers.
