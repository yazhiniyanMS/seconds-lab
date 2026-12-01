# Security audit — 2026-12-01 (Milestone 10)

Scope: local API and UI, MCP (stdio + HTTP), sync relay and client, pairing, recovery, local-model extraction,
secrets on disk, dependencies. Method: code review of every network-facing handler, targeted tests, `npm audit`.

## Findings and fixes

| # | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| 1 | High | Relay `POST /v1/vaults` stored the vault before verifying the recovery-authority enrollment. A request with a bad signature got 400 but **claimed the vault id**; the real owner then got `409 EXISTS`. | Verify first; insert vault + first device in one transaction. | hardening.test.ts "rejected registration cannot squat" |
| 2 | Medium | A relay reachable from the network let anyone register vaults and use its disk (per-vault quota only). | `--registration-token` / `BRAINOS_RELAY_TOKEN`; `brain relay` refuses to listen on a non-loopback address without one unless `--open-registration`. Constant-time comparison. | hardening.test.ts "registration token" |
| 3 | Medium | A failed `brain sync setup` (relay down, wrong token) left keys behind, so every retry failed with "already initialised". | Roll back what setup created on this device (`abortInit`); the vault key was never sent. | same test (retry succeeds) |
| 4 | Medium | Sync state (version vectors, unsent-change outbox) lived in the disposable index; deleting or rebuilding a corrupt index lost it. | Separate `sync.db` (synchronous=FULL), migrated automatically from 0.7. | hardening.test.ts "survives an index rebuild" |
| 5 | Low | Relay per-IP rate-limit map could grow without bound. | Pruned when large. | — |
| 6 | Low | Relay client errors dropped the error code (`Relay 403: `). | Code and message included. | — |
| 7 | Low | Focus outlines removed on inputs and graph menus (keyboard users lost their place). | Visible `:focus-visible` ring everywhere. | browser audit (docs/ACCESSIBILITY.md) |

## Checked, no change needed
* API: loopback-only bind, per-device bearer token (constant-time), Host and Origin checks (DNS rebinding / CSRF),
  body limits, `..`/absolute/NUL path rejection, symlink resolution confined to the vault (api.test.ts).
* UI: all note content is HTML-escaped before Markdown formatting; links limited to http(s) with `noopener`;
  the pairing QR is generated locally as SVG from our own payload.
* Pairing: code hashed before reaching the relay, single use, 10 min expiry, 5 attempts, per-IP rate limit; SAS
  comparison defeats key substitution by the relay.
* Signed relay requests cover method, path **and query**, timestamp (±5 min) and nonce (replay rejected).
* Local-model extraction: prompt injection inside a note can only change what the model proposes, and every proposal
  must quote the note verbatim and be approved by the user.
* `npm audit --omit=dev`: 0 vulnerabilities (4 runtime dependencies).

## Residual risks (accepted, documented)
* No encryption at rest beyond the OS disk encryption; secrets are 0600 files, not in the OS keychain.
* A revoked device keeps whatever it already downloaded and the old vault key (no rotation yet).
* Relay metadata: file count, sizes, timing and device names are visible to the relay operator.
* MCP limits what this server exposes, not what an agent process can do on the machine.
