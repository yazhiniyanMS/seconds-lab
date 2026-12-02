# Developer guide (Milestone 17)

## Ways to build on BrainOS
| You want to… | Use | Doc |
|---|---|---|
| Read/write memories from a script or app | `/v1` REST + SDKs (TypeScript, Python), scoped keys | INTEGRATIONS.md, `docs/openapi.json` |
| Give an AI agent memory | MCP (stdio or HTTP) | MCP_SETUP.md, MCP_TOOLS.md |
| React to events / run on a schedule | Plugins + automations | INTEGRATIONS.md |
| Capture from the browser | Extension | BROWSER_EXTENSION.md |
| Read the vault directly | It is Markdown + YAML; validate with the JSON Schemas | `docs/schemas/*.schema.json`, NEURON_MODEL.md |
| Sync a new kind of device | The relay protocol | SYNC_ARCHITECTURE.md, ENCRYPTION.md, ANDROID.md (a worked port) |
| Host the relay | Docker / systemd | SELF_HOSTING.md |

## Contracts
* **OpenAPI 3.1** for `/v1`, generated from the live tool registry: `node scripts/gen-openapi.ts` → `docs/openapi.json`
  (a test fails if it is stale). Auth: `Authorization: Bearer brk_…`.
* **JSON Schemas** (draft 2020-12, versioned `v1`) for neuron frontmatter, `vault.yaml`, `permissions.yaml`, plugin
  manifests and `automations.yaml`: `node scripts/gen-schemas.ts`. They validate real vault files in tests.
* **Permission model**: every key/agent has `read`, `include_sensitive`, `write: none|propose|direct`, writable
  `projects`, optional `read_projects`. `secret` memories are never returned to agents. Writes are attributed and audited.
  Sensitive knowledge is not exposed by default.
* Stability rules: COMPATIBILITY.md.

## Plugin development loop
```bash
mkdir -p ~/.brainos/plugins/my-plugin && $EDITOR ~/.brainos/plugins/my-plugin/plugin.yaml
brain plugin test my-plugin      # manifest vs schema + run against a throwaway example vault; shows proposals and permission denials
brain plugin enable my-plugin    # pins the code you reviewed
brain plugin run my-plugin       # against your real vault
```
Example: `examples/plugins/weekly-digest`. Test your own code against real responses with the SDK; use a read-only key
while developing.

## Working on BrainOS itself
* Node ≥ 24 runs `src/*.ts` directly (no build); `npm test` (≈ 10 s), `npm run typecheck`. `erasableSyntaxOnly`: no
  enums or parameter properties.
* Layout: `src/vault` (files), `src/index` (derived SQLite), `src/neurons`, `src/search`, `src/context`, `src/projects`,
  `src/inbox`, `src/memory`, `src/mcp`, `src/api` (+ `keys.ts`), `src/sync`, `src/automation`, `src/intelligence`,
  `src/ui` (single-page UI, no framework), `android/`, `macos/`, `extension/`, `sdk/`.
* Rules we hold to: never overwrite user data; derived data is disposable; agents propose, the user approves; every claim
  cites evidence; do not mark something verified that was not run (see TESTING.md for what each test proves).
