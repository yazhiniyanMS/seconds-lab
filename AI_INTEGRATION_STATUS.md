# AI integration status (2026-12-02)

**Code:** `src/ai/providers.ts` (providers, secrets, adapters), `src/ai/assistant.ts` (retrieval, ask, extraction), API `/api/ai/*`, UI `src/ui/assistant.js`.

| Capability | Status |
|---|---|
| Adapters: Anthropic (`/v1/messages`), OpenAI (`/chat/completions`), Ollama (`/api/chat`), LM Studio and any OpenAI-compatible endpoint | ✅ implemented (non-streaming) |
| Add / edit / remove provider, endpoint, model, default, per-feature (Ask, extraction) | ✅ |
| Keys | ✅ write-only. macOS Keychain (service “BrainOS AI”); 0600 file elsewhere. Never returned by any endpoint, never in the vault, never synced, never logged |
| Test connection | ✅ a real request (`GET` models); success is only reported from a real response. Errors are classified: bad credentials, model not found, rate limit, timeout, unreachable, cancelled |
| Fetch models | ✅ |
| Ask (assistant) | ✅ retrieval-grounded: hybrid search → privacy filter → ≤8 records, ≤7,000 chars → provider → answer with numbered, linked sources; “not enough information” is returned **without calling the provider** when nothing matches |
| Preview what is sent | ✅ exact context and counts shown before sending; audit log records provider, record count, characters (never the question text) |
| Cloud consent | ✅ cloud providers refuse to run until “Allow sending selected records” is on; sensitive records are never sent to cloud even if requested; `secret` never |
| AI memory proposals | ✅ from pasted text, a memory, a session, or an answer → inbox proposals with provenance (`by: agent`, provider, model, quote evidence). Items whose quote is not in the source are **dropped** |
| Cancellation, timeout | ✅ `/api/ai/cancel`, per-request timeout |
| Structured tool-calling / AI proposing arbitrary operations (update goal, link records, …) | ❌ not implemented. Extraction proposes memories/decisions/tasks only, through the Inbox. No AI path can write directly or run commands |
| Streaming responses | ❌ |

## Verification — read carefully
* **Automated, against LOCAL MOCK servers I wrote** (`test/ai.test.ts`, 8 tests, every name starts with “mock:”): CRUD, key redaction, bad credentials, unreachable, timeout, cancel, consent, privacy filtering, “nothing sent when nothing matches”, extraction validation, Anthropic request shape.
* **Driven in the running UI against a mock Ollama on 127.0.0.1:11999**: add provider → Test (“Connected”) → Preview → Ask → answer with sources → Propose → inbox item with `via: ai-extract`.
* **Not verified: any real model.** No Ollama model is installed and no API keys are configured here. `test/ai-live.test.ts` runs real checks when `ollama` is running or `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` is set; here all 3 are **skipped**. Real-provider response formats, token limits and model quality are therefore unverified.


---
# Update: accounts, wizard and MCP agents (2026-12-02, later)

## Two separate systems (AI Connections now has tabs: AI Providers · AI Assistant · MCP Agents · MCP Server · Permissions · Activity · Troubleshooting · API access)

### A. AI Providers (AI used *inside* BrainOS) — `#/ai/providers`
* **7-step wizard**: provider → authentication → credentials/endpoint → model → real test → save (+ data sharing, default) → open Assistant. Cancel or back-out removes a half-created provider. Failures (unreachable endpoint, bad key, no models) stay on the step with the message; typed values are kept.
* **Authentication — what is and is not offered.** Anthropic and OpenAI authenticate API use with **API keys only**; neither lets third-party apps use a Claude.ai or ChatGPT *subscription* login, so no OAuth/subscription option is offered (the wizard says so). Ollama / LM Studio need no credentials. OpenAI-compatible endpoints take an optional key.
* **Real test** = list models, then a real generation request (“reply ok”). Status is shown only from that response. Credential values are redacted from any message that echoes them (test: `mock: test with chat…`).
* Keys: macOS Keychain (service “BrainOS AI”); never returned, logged or stored in the config file.

### B. MCP Agents (external clients connecting *to* BrainOS) — `#/ai/agents`
Per client (Claude Code, Claude Desktop, Codex CLI, Cursor, VS Code, other) the UI shows five separate facts, each from its own evidence: **Config detected** (client config file/CLI contains `brainos`), **Installed by BrainOS** (BrainOS wrote it), **Tested by BrainOS** (BrainOS itself launched the configured command, did the MCP handshake and called `memory_search`; those calls are logged as `connection-test` and never counted as client usage), **Client connected** (an `mcp.connect` event from the client's own handshake, with its real name/version), **Tool call succeeded / last successful interaction** (a successful tool call that was not a BrainOS test). The old “Verified” label is gone from the UI.
* **Connect** writes the client's own config only after an explicit confirm, keeping existing settings and making a timestamped backup; refuses to touch invalid JSON or an existing `brainos` entry; **Disconnect** removes only that entry. Claude Code uses `claude mcp add --scope user`.
* **Revoke / Restore** edits the agent's capability in `system/permissions.yaml` (comments preserved); enforced on the next call; denied calls are logged.
* Identity is the `--agent` name in the configuration: attribution, not authentication.

### What was actually run
* **Automated, real processes** (`test/mcp-clients.test.ts`, 6 tests): real `node src/mcp/stdio.ts` launched by the SDK client; install/uninstall into a temp home; revoke → the same `memory_search` is denied and logged; restore → works again. No real client config is touched (`BRAINOS_CLIENT_HOME`).
* **Real client, real handshake:** in a sandbox HOME I used the UI/API to **Connect Claude Code** (ran the real `claude mcp add`), then ran the real **`claude mcp list`** → “brainos … ✔ Connected”. BrainOS recorded `mcp.connect` from `claude-code 2.1.329` (not a test).
* **Provider wizard** driven end-to-end in the UI against a local mock Ollama (not a real model): all 7 steps, cancel cleanup, unreachable-endpoint recovery.

### Not done / not verified
* **No model-driven tool call from Codex CLI or Claude Code was executed.** That needs their own login/quota; the sandbox had none and I did not use your credentials. So “Tool call succeeded” for those clients is demonstrated only by the BrainOS test (labelled as such), not by the client app. Earlier (2026-12-01) a Codex `exec` run did call tools; that evidence is in `docs/MCP_CLIENTS.md`.
* No real Anthropic/OpenAI/Ollama request was made (no key/model here). Live tests remain skipped.
* Claude Desktop, Cursor, VS Code install paths are tested with files in a temp home only, not against the real apps.
* Not built: tool-calling/AI-driven actions beyond inbox proposals; streaming; OAuth (not offered by providers).
