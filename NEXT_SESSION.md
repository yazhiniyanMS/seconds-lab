# Next session

## Current objective
**Milestone 10 — Hardening & release:** desktop shell, packaging/installer, encryption at rest, accessibility pass,
performance and failure testing.

## Current status
M1–M9 complete (STATUS.md). M9: quote-verified local-model extraction, link/contradiction suggestions with measured
floors, faster consolidation. 165/165 tests passing.

## Last completed step
Milestone 9 committed and pushed.

## Immediate next actions
1. Re-read the M10 section of the master directive; list release blockers (install, first run, upgrade, uninstall).
2. Desktop shell decision (Tauri vs Electron vs browser + tray) recorded in DECISIONS.md with measured size/startup.
3. Optional encryption at rest for the index and secrets (OS keychain where available).
4. Accessibility pass on all screens (keyboard, focus, contrast, screen reader labels).
5. Failure tests: disk full, corrupt index, killed mid-write, relay down; upgrade/migration test from 0.1 vault.

## Commands
```bash
npm test
```
```bash
node bench/memory-intel-eval.ts qwen2.5:1.5b
```

## Owner input required
None to start. Code signing for installers would need the owner's developer certificates. Physical two-device sync
test (M8) still needs a second device.
