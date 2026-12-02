# Compatibility policy

BrainOS versions follow `MAJOR.MINOR.PATCH`. What is stable, and how it changes:

| Surface | Stability | Rule |
|---|---|---|
| **Vault format** (`system/vault.yaml` `format_version`, Markdown + frontmatter, folder layout) | Stable | Additive only within a format version. An app that sees a *newer* `format_version` refuses to open the vault instead of rewriting it. Old vaults are migrated forward on open, with a backup. |
| **Public schemas** (`docs/schemas/v1/*`: neuron, vault, permissions, plugin, automations) | Versioned (`v1`) | New optional fields may appear in v1. Readers must ignore unknown keys. A breaking change ships as `v2` alongside `v1`. |
| **Integration API `/v1`** (REST over the tools; `docs/openapi.json`) | Stable | Tools are never removed or re-typed within v1; new tools and new *optional* arguments/result fields may be added. Removal needs a deprecation release (flagged in `GET /v1/tools` and the changelog) and a new major API version. |
| **MCP tools** | Same as `/v1` (same implementation) | |
| **SDKs** (`sdk/`) | Follow the API | Helpers are thin wrappers; `call(tool, args)` always works for every tool. |
| **Plugin manifest and runtime contract** (env vars `BRAINOS_API`, `BRAINOS_KEY`, `BRAINOS_EVENT`, JSON event on stdin) | Stable | Additive. Pinning (hash) means an updated plugin must be re-enabled by the user. |
| **Sync protocol** (relay API `/v1/vaults/…`, op/blob encryption) | Stable within a major version | Devices of different minor versions interoperate; the relay stores opaque ciphertext so it does not need to be upgraded in lockstep. |
| **`/api` (the app's own UI endpoints)** | **Internal** | May change in any release. Do not build on it; use `/v1`. |
| **CLI** | Stable commands, additive flags | Output with `--json` is stable; human output is not. |

Security fixes may break any of the above when unavoidable, and are called out in the changelog.
