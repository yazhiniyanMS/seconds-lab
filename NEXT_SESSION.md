# Next session

## Current objective
**Milestone 8 — Cross-device synchronization, device pairing and encrypted replication.**

## Current status
M1–M7 complete and verified (STATUS.md). Sync today: the vault works with folder-sync tools (Syncthing/iCloud/
Dropbox/git); conflict copies and duplicate ids are detected and resolved without loss (`src/sync/sync.ts`); each
device keeps its own index. Missing: device identity keys, pairing, change journal, encrypted LAN/relay sync.

## Last completed step
Milestone 7 committed and pushed; 148/148 tests; Codex cross-provider handoff verified.

## Immediate next actions
1. Device identity: Ed25519 signing + X25519 key pair per device (node:crypto), stored in ~/.brainos/secrets (0600);
   vault key (random 32 bytes) wrapped per device; recovery key (printable) wraps the vault key.
2. Change journal: per-device append-only op log of file-level changes (path, op, content hash, Lamport clock,
   device, deps); built from the file watcher/indexer; derived data never synced.
3. Sync protocol: exchange vectors/cursors, pull missing ops, fetch blobs by hash, AES-256-GCM encrypted payloads
   signed by the device key; replay protection; idempotent apply with atomic writes; concurrent edits → conflict copies
   (reuse resolveConflict); revocation list.
4. Transports: LAN (HTTP on loopback/LAN with mDNS discovery optional) and a minimal relay server (`server/relay.ts`)
   that stores only ciphertext; Docker file.
5. Pairing: short-lived pairing code/QR payload (ephemeral X25519 + SAS confirmation), vault key transfer encrypted.
6. Devices UI; multi-instance tests (two BRAINOS_HOME + two vault dirs + relay in-process).

## Commands
```bash
npm test
```
```bash
npm run typecheck
```

## Owner input required
None for M8 implementation. Testing on two physical devices would need the owner.
