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
