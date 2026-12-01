# Security

## Threat model
| Asset | Threat | Mitigation | Residual risk |
|---|---|---|---|
| Vault contents | Agent over-reach via MCP | per-agent capabilities (`system/permissions.yaml`): read / write none·propose·direct / delete / project lists; default = propose, no delete | An agent with `direct` can write plausible false memories; provenance + history make them attributable and reversible |
| Sensitive memories | Leakage into AI context | `privacy: sensitive` excluded from search/context unless requested **and** the agent has `include_sensitive`; `secret` never returned to agents | Privacy is per-memory metadata; misclassified data is exposed like any other |
| Vault files | Path traversal through MCP/API | `safeJoin` rejects absolute paths, `..`, NUL, and symlinks resolving outside the vault; API edits limited to .md/.txt outside `system/` | — |
| Local API | Other local processes / malicious web pages | binds 127.0.0.1 only; bearer token (32 random bytes, `~/.brainos/secrets/api-token`, mode 0600) on every `/api` call; Host header allowlist (DNS rebinding); Origin check; CSP; 2 MB body limit; rate limit | Any process running as your user can read the token file — same trust as your files |
| Repositories | Accidental modification | git wrapper allows only read subcommands; `GIT_OPTIONAL_LOCKS=0` | — |
| Network | Unexpected egress | no telemetry; no network calls in core paths (tested); embedding provider refuses non-loopback endpoints | Ollama itself is a separate program you control |
| Data loss | Sync conflicts, bad edits, crashes | atomic writes, history snapshots, soft delete to `archive/`, conflict losers archived, verified backups | Folder-sync tools can still lose data outside this app's control |
| Audit integrity | Tampering | per-device append-only JSONL in `system/audit/` | Not cryptographically protected; anyone with file access can edit it |

## Not implemented (do not assume)
* Encryption at rest — rely on FileVault/BitLocker/LUKS. A robust encrypted-vault mode is on the roadmap; a weak one was deliberately not built.
* OS keychain storage — the API token, MCP token, device keys and vault keys are files in `~/.brainos/secrets` (dir 0700, files 0600;
  `brain doctor` checks and `--fix` tightens them). No third-party API keys are stored anywhere by this app.
* MCP over the network — the Streamable HTTP transport binds to loopback only, with its own token (docs/MCP_SECURITY.md).
* Vault key rotation after revoking a device (docs/PAIRING.md).
* Sandboxing of agents — MCP limits what *this server* exposes, not what the agent process can otherwise do on your machine.

## Audits
* 2026-12-01 (M10): docs/SECURITY_AUDIT.md — findings, fixes and residual risks.
