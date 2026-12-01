# Testing

```bash
npm test
```

```bash
npm run typecheck
```

`node:test`, one process per file, each with its own temporary `BRAINOS_HOME` and vaults (removed on exit).

| File | Covers |
|---|---|
| vault.test.ts | create/reopen persistence, plain-Markdown format, non-empty dir refusal, path traversal, interrupted-write recovery, frontmatter errors |
| neurons.test.ts | schema/validation, provenance, history, optimistic concurrency, links/unlink/supersede, wikilinks, external edits re-indexed, index rebuild preserves knowledge, soft delete |
| search.test.ts | synthetic 3-domain dataset: project recall, **unrelated queries return nothing**, project scope isolation, privacy, superseded handling, entity boost, filters, stemming |
| context.test.ts | **all presets within budget**, custom budget + omitted list, decisions always included, tiers, no cross-project leakage, dedup, sensitive exclusion, transparency |
| inbox.test.ts | rule extraction (+code fences ignored), raw processing preserves originals, approve/reject, duplicate + conflict surfacing, consolidation keeps provenance |
| health.test.ts | all detectors fire; health is read-only |
| sync.test.ts | conflict name patterns, two-device simulation with separate indexes, conflict detection + diff + keep-both/keep-conflict without loss, duplicate ids, disposable index |
| backup.test.ts | verified round-trip, non-empty refusal, tamper detection, JSONL export, **offline: zero network calls** |
| mcp.test.ts | **real stdio subprocess + official SDK client**: tool list/schemas, retrieval, sensitive exclusion, propose-by-default, denied delete/task writes, per-project direct write, read-only agent, audit entries, invalid input |
| handoff.test.ts | agent A hands off via MCP, agent B resumes via `project_resume` and `memory_context` |
| api.test.ts | loopback bind, token, Host/Origin checks, UI has no secret, file confinement, conflict detection on save, all screen endpoints |
| cli.test.ts | end-to-end CLI flow; error codes/exit status |
| watcher.test.ts | external file write → re-indexed |
| git-manuals.test.ts | git wrapper refuses write commands; manual cites hashed sources, detects staleness, never overwrites user edits, repo untouched |
| embeddings.test.ts | **plumbing only (stub vectors)**: fusion, caching, model switching; non-local endpoint refused |

Last run (2026-12-01): 73 tests, 73 pass, 0 fail, ~4.2 s. Typecheck clean.
Not covered by automated tests: real embedding model quality, real Claude Code/Codex clients, real multi-device sync, UI interactions (UI was checked manually in a browser).
