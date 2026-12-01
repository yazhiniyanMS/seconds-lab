# Operations: checks, backups, recovery

## `brain doctor [--fix]`
Checks the runtime (Node ≥ 24), vault format, index integrity and schema, that every note is indexed, sync state
integrity and pending uploads, temp files from interrupted writes, permissions of keys and tokens, free disk space,
and the age of the last backup. `--fix` only does safe things: full re-index, remove abandoned temp files (the real
files are never touched), tighten permissions. Exit code 1 when an error remains. The same report is at `GET /api/doctor`.

## What is safe to delete
* `~/.brainos/indexes/<vault>/index.db` — derived; rebuilt from the vault on next start.
* **Not** `sync.db` next to it — it holds changes not yet uploaded and per-file version vectors. If it is damaged,
  back up the vault first; moving it aside makes the next sync re-check every file against the relay.
* **Not** `~/.brainos/secrets` — device keys and vault keys (recoverable only with the recovery key).

## Crash safety
Every vault write goes to a temp file, is fsynced, then renamed over the target. A process killed mid-write leaves
the previous complete file (tested by killing a writer with SIGKILL, test/hardening.test.ts). A corrupt index is
detected on open (`quick_check`), moved aside as `index.db.corrupt-<time>` and rebuilt.

## Backups
* `brain backup` → `~/.brainos/backups/*.tar.gz` with a SHA-256 manifest.
* `brain restore <archive> <empty-folder>` verifies every file against the manifest.
* The vault is plain files: Time Machine, restic, git or any folder backup also works.

## Upgrading
Install the new version. The index migrates itself (or is rebuilt); 0.7 sync state moves into `sync.db` on first
use. The vault format is versioned (`system/vault.yaml`); a newer vault format refuses to open in an older app
instead of being rewritten.
