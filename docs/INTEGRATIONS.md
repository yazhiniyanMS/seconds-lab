# Integrations: API keys, REST tools, SDKs, plugins, automations (Milestone 12)

Everything runs locally against `brain ui` (loopback only). Agents that speak MCP should keep using MCP
(docs/MCP_SETUP.md); this is for scripts, apps, workflow tools and plugins.

## Scoped API keys
```bash
brain token create zapier --write propose --projects garden
```
* A key acts as one agent (`api-<name>`) with its own capability: read, sensitive (off by default), write mode
  `none | propose | direct`, writable projects, optional readable projects (`--read-projects`), optional expiry (`--days`).
* Shown once; only a SHA-256 is stored (`~/.brainos/secrets/api-keys.json`, 0600). `brain token list | revoke`.
  Also in AI Connections → Integration API keys.
* `/v1` accepts only these keys; the app's own full-access UI token is rejected there, and keys are rejected on `/api`.

## REST tools (`/v1`)
| | |
|---|---|
| `GET /v1/whoami` | the key's agent, capability, expiry |
| `GET /v1/tools` | the 39 tools with JSON schemas (same as MCP, docs/MCP_TOOLS.md) |
| `POST /v1/tools/<name>` | body = tool arguments → `{ "result": … }`; errors `{ error, message }` with 400/403/404 |

Calls go through the MCP tool layer in-process (MCP SDK in-memory transport), so validation, permission checks,
attribution, conflict-safe writes and the audit log are identical to MCP clients.

## SDKs (no dependencies)
* TypeScript/JavaScript: `sdk/typescript/brainos.ts` — `new BrainOS({ key }).search('…')`, `.context(task)`,
  `.remember(memory, attribution)`, `.propose(memory, reason)`, `.resume(project)`, `.call(tool, args)`.
* Python ≥ 3.8: `sdk/python/brainos.py` — same methods; raises `BrainOSError(status, code)`.
Both read `BRAINOS_API` (default `http://127.0.0.1:7878`) and `BRAINOS_KEY`.

## Plugins
A folder in `~/.brainos/plugins/<name>/` with `plugin.yaml`:
```yaml
name: weekly-digest
description: Proposes a weekly digest
command: [python3, main.py]
timeout_s: 60
permissions: { write: propose }      # same fields as a key
```
* Local code only: never synced, and it runs only after `brain plugin enable <name>`. Enabling pins a hash of the
  manifest and the files the command names; a changed plugin refuses to run until enabled again.
* Each run: a temporary key (10 minutes, revoked afterwards) with the declared permissions; `BRAINOS_API`,
  `BRAINOS_KEY`, `BRAINOS_EVENT` in a minimal environment; the event as JSON on stdin; timeout; output capped at 64 KB.
* `brain plugin list | enable | disable | run <name>`. Example: `examples/plugins/weekly-digest`.

## Automations
`system/automations.yaml` in the vault (syncs to every device; run state is per device):
```yaml
automations:
  - { name: nightly-backup, at: "02:00", run: backup }
  - { name: tidy, every: 6h, run: inbox.consolidate }
  - { name: on-capture, on: inbox.raw, run: inbox.process }
  - { name: digest, at: "18:00", run: "plugin:weekly-digest" }
```
Triggers: `every` (15m, 2h, 1d), `at` (daily HH:MM), `on` (`inbox.raw`, `proposal.created`, `note.changed`, `sync.done`,
`capture`). Actions: `inbox.process`, `inbox.suggest`, `inbox.consolidate`, `backup`, `doctor`, `sync`, `review.weekly`,
`plugin:<name>`. Invalid entries are reported, not run. The runner lives in `brain ui`; `brain automation list | run`.
Runs are logged to `~/.brainos/automations.log` and shown in AI Connections.

## Not included
Hosted connectors to third-party services (Gmail, Slack, Notion…): they would need accounts and network access the
local-first design avoids by default. Use a plugin or the SDK to bridge them under a scoped key.
