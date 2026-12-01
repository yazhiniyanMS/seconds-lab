# Multiple devices

Two options: **encrypted relay sync** (built in, M8 — see SYNC_ARCHITECTURE.md, PAIRING.md, ENCRYPTION.md,
RECOVERY.md, RELAY_DEPLOYMENT.md, CONFLICT_RESOLUTION.md) or **folder sync** with an external tool (below).

## Folder sync

Sync **only the vault folder** with Syncthing, iCloud Drive, Dropbox or git. Never sync `~/.brainos` (indexes, token).
Each device rebuilds its own index automatically on open and via `brain watch` / `brain ui`.

* Conflicts: sync tools create copies (`*.sync-conflict-*`, `(conflicted copy)`, `name 2.md`). `brain sync conflicts`
  lists them; `brain sync diff <path>`; `brain sync resolve <path> --keep original|conflict|both`. The losing version
  is moved to `archive/conflicts/`, never deleted. The Sync screen does the same.
* Audit logs are per-device files, so they never conflict.
* Backups: `brain backup` → `~/.brainos/backups/*.tar.gz` with a SHA-256 manifest; `brain restore <file> <empty-dir>` verifies every file.
* Verified so far: simulated two-device sync in tests. Not yet verified on two physical devices.

## Troubleshooting encrypted sync

* `offline` — relay unreachable; BrainOS retries with backoff (30 s → 10 min). `brain sync now` retries immediately.
* `DEVICE_REVOKED` / `401` — this device was revoked or its clock is off by > 5 min.
* `Rejected: … unknown signer` — an op from a device this one has not seen enrolled yet; it is retried on the next sync.
* Pairing "not waiting for approval" — the 10-minute code expired or pairing was started from another process; start again.
