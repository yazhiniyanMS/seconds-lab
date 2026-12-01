# Encrypted device sync — architecture (M8)

Two ways to keep devices in step; pick one per vault.

| | Folder sync (M1) | Encrypted relay sync (M8) |
|---|---|---|
| Transport | Syncthing, iCloud, Dropbox, git | `brain relay` you run (or any host running it) |
| Server sees | depends on the tool | ciphertext, sizes, timing, device public keys |
| Conflicts | tool's copies, resolved with `brain sync resolve` | deterministic, same result on every device |

## Pieces

* `src/sync/crypto.ts` — Ed25519 signing, X25519 key agreement, AES-256-GCM, HKDF subkeys, scrypt recovery KEK, SAS.
* `src/sync/devices.ts` — per-device keys (`~/.brainos/secrets/device-keys.json`, 0600), vault key, device registry
  (`system/devices/*.yaml` inside the vault, so it syncs and is signed like any file).
* `src/sync/engine.ts` — scans the vault, keeps a version vector per file (`sync_state`), a durable outbox (`sync_ops`),
  pushes encrypted ops/blobs, pulls and applies remote ops, resolves concurrent edits.
* `src/sync/relay.ts` — the relay: SQLite (`relay.db`) + blob files. Verifies every request signature; never holds keys.
* `src/sync/pairing.ts` — setup, pairing (QR/code + SAS), revoke, recovery.
* `src/sync/service.ts` — background loop in `brain ui`: every 60 s and on every vault change; exponential backoff
  30 s → 10 min when the relay is unreachable. States: `disabled | idle | syncing | offline | failed`.

## Data flow

1. Local change → watcher → `SyncService.poke()` → `scanLocal()` bumps the file's version vector and queues an op.
2. `push()` encrypts content (blob id = HMAC of plaintext under a vault subkey, so the relay cannot test guesses),
   uploads the blob, then posts the op `{path, vv, hash, blob, deleted}` sealed with the vault key and signed by the device.
3. Other devices `pull()` ops after their cursor, verify the signer is an active enrolled device, decrypt, compare vectors:
   newer → apply; older → ignore; concurrent → conflict rule (CONFLICT_RESOLUTION.md).
4. The derived index (`~/.brainos`) is never synced; each device re-indexes what it receives.

## Request authentication

`Authorization: BrainSig device=…,ts=…,nonce=…,sig=…` over `METHOD\npath+query\nts\nnonce\nsha256(body)`.
Relay rejects clock skew > 5 min and any reused nonce.

## Not implemented / not verified

* LAN discovery (mDNS) and direct device-to-device transfer: all traffic goes through a relay.
* Tested with separate processes and separate key stores on one machine (test/sync-devices.test.ts, manual UI pairing).
  **Not yet tested on two physical devices or across a real network.**
* Mobile clients (M11) do not exist yet; the pairing payload is ready for them.
