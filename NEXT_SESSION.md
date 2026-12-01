# Next session

## Current objective
**Milestone 9 — Memory intelligence:** extraction, consolidation and relationship suggestions on top of the
rules-based pipeline, with an optional local LLM (Ollama) and everything landing as reviewable proposals.

## Current status
M1–M8 complete (STATUS.md). M8: encrypted relay sync, pairing, revoke, recovery, background sync, Devices UI.
157/157 tests. Rules-based extraction/consolidation exists (Memory Inbox, `memory_consolidate`).

## Last completed step
Milestone 8 committed and pushed.

## Immediate next actions
1. Audit the existing rules-based extractor and inbox (src/memory/*) and list gaps against the M9 spec.
2. Optional local-LLM extractor via Ollama (detect availability, model choice in Settings, strict JSON schema, every
   candidate carries evidence spans; falls back to rules when no model).
3. Relationship suggestions (entity co-occurrence + embeddings) as proposals with reasons; accept/reject in the inbox.
4. Consolidation: merge/supersede proposals for near-duplicates and contradictions, never automatic.
5. Evaluation set + tests; docs (MEMORY_INTELLIGENCE.md).

## Commands
```bash
npm test
```
```bash
npm run typecheck
```

## Owner input required
None. Physical two-device sync test (M8) still needs the owner's second device.
