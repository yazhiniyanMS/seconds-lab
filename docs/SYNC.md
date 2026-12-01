# Multiple devices

Sync **only the vault folder** with Syncthing, iCloud Drive, Dropbox or git. Never sync `~/.brainos` (indexes, token).
Each device rebuilds its own index automatically on open and via `brain watch` / `brain ui`.

* Conflicts: sync tools create copies (`*.sync-conflict-*`, `(conflicted copy)`, `name 2.md`). `brain sync conflicts`
  lists them; `brain sync diff <path>`; `brain sync resolve <path> --keep original|conflict|both`. The losing version
  is moved to `archive/conflicts/`, never deleted. The Sync screen does the same.
* Audit logs are per-device files, so they never conflict.
* Backups: `brain backup` → `~/.brainos/backups/*.tar.gz` with a SHA-256 manifest; `brain restore <file> <empty-dir>` verifies every file.
* Verified so far: simulated two-device sync in tests. Not yet verified on two physical devices.
