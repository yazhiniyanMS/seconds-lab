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
| ios: VectorsTests.swift + LiveRelayE2ETests.swift | Swift port reproduces/verifies desktop signatures, shared keys, SAS, subkeys, blob ids, sealed boxes, conflict names (`cd ios && swift test`); live relay + desktop scenario (`node scripts/android-e2e.ts ios`) |
| android: CryptoVectorsTest.kt | Kotlin reproduces desktop Ed25519 signatures, X25519+HKDF shared keys, SAS, subkeys, blob ids, opens desktop AES-GCM boxes (tamper/AAD rejected), conflict names, version vectors, unsafe paths (`cd android && ./gradlew :app:testDebugUnitTest`) |
| android: LiveRelayE2ETest.kt + scripts/android-e2e.ts | real relay + desktop vault + Kotlin client: pairing with matching codes, full initial sync byte-identical, phone capture → desktop, desktop edit → restarted phone |
| intelligence.test.ts | goal momentum with evidence, stalled-goal / recurring / unsolved-problem / no-rationale insights, next actions across projects ordered by priority, weekly review content + indexing + never overwriting an edited review, ISO weeks |
| extension.test.ts | manifest minimality, proposal building, CORS preflight, key auth, arrival in the Memory Inbox, origin refusals (live API; not a real browser) |
| relay-admin.test.ts | operator token gating of stats/metrics, backup while running, restore, devices moved to the restored relay keep syncing |
| developer.test.ts | JSON Schemas validate every neuron of the example vault + vault/permissions/automations, schemas and OpenAPI are current, plugin harness (valid run, permission denial reported, invalid manifest) |
| integrations.test.ts | /v1 key auth (UI token/revoked/expired rejected), scope enforcement over REST (read-only, project-limited), unknown tool 404, input validation 400, audit under the key's agent, Python SDK live, plugins (enable required, pinned hash, temporary key revoked, timeout kill), automations (validation, every/at scheduling, events, no re-run) |
| hardening.test.ts | corrupt index rebuilt on open with nothing lost, 0.7 sync state migrated to sync.db and surviving an index rebuild, doctor detection + safe fixes, **SIGKILL mid-write leaves only complete notes**, relay registration token, rejected registration cannot squat a vault id, failed setup retryable |
| memory-intel.test.ts | quote location/chunking, invented quotes and bad types dropped, rule+model merge, model failure falls back to rules, mention/lexical/semantic link suggestions, no re-proposal of linked/pending/rejected pairs, contradiction proposals (reject keeps both, approve supersedes), **real qwen2.5:1.5b extraction** |
| sync-devices.test.ts | crypto round trip/tamper, setup + relay registration, pairing with SAS in a separate process and key store, wrong SAS rejected, two-way replication, concurrent edits converge with one identical conflict copy, revocation blocks a device, recovery from relay with the recovery key, relay never sees plaintext |
| sync.test.ts | conflict name patterns, two-device simulation with separate indexes, conflict detection + diff + keep-both/keep-conflict without loss, duplicate ids, disposable index |
| backup.test.ts | verified round-trip, non-empty refusal, tamper detection, JSONL export, **offline: zero network calls** |
| mcp.test.ts | **real stdio subprocess + official SDK client**: tool list/schemas, retrieval, sensitive exclusion, propose-by-default, denied delete/task writes, per-project direct write, read-only agent, audit entries, invalid input |
| handoff.test.ts | agent A hands off via MCP, agent B resumes via `project_resume` and `memory_context` |
| api.test.ts | loopback bind, token, Host/Origin checks, UI has no secret, file confinement, conflict detection on save, all screen endpoints |
| cli.test.ts | end-to-end CLI flow; error codes/exit status |
| watcher.test.ts | external file write → re-indexed |
| git-manuals.test.ts | git wrapper refuses write commands; manual cites hashed sources, detects staleness, never overwrites user edits, repo untouched |
| graph.test.ts | graph queries over real neurons: overview limits/edge accuracy, depth/hops/cycles/node limit, relationship filter, combinable filters, status visibility, project/person/topic brains, suggestions + aliases, node detail, edit/restore persistence, discovery evidence, timeline, device-local state |
| graph-api.test.ts | graph HTTP endpoints, search→node mapping, relationship create/change/confirm/delete persisted to files, state round-trip/reset, error codes, UI asset serving + traversal, index migration upgrade |
| graph-core.test.ts | the shipped browser graph-core.js (run in a VM): stable merge, collapse semantics, focus BFS, arrow navigation, all layouts, force convergence + O(n) at 5k, label collision, hit-testing, encoding |
| chunker.test.ts | heading hierarchy, exact line ranges, code/tables/lists intact, size-bounded splits with merged tails, provenance stored by the indexer |
| retrieval.test.ts | query syntax + injection safety, inline filters, phrases/prefix/exclude, highlights, pagination, title/alias signals, durable vs transient recency, contradictions, archived/proposed, cache invalidation, modular retrievers, semantic failure fallback, embedding sync cancel/failure/resume, **real nomic-embed-text paraphrase search + model migration** |
| context2.test.ts | interpretation, constraints, unfinished tasks, provenance lines, contradictions, graph-aware expansion, personal exclusion, per-category limits, include/exclude, budgets for every preset, expand |
| project-intel.test.ts | per-language symbols/imports with lines, repo import (no execution, repo untouched, resolution), every manual citation valid, env values never copied, freshness with commits/files since verification, user-edit protection on reindex, code summary, remove, PDF extraction (plain/Flate) and PDF search |
| mcp2.test.ts | all 38 tools registered; attributed create; duplicate and conflict handling with supersede approval; speculative origins unconfirmed; sessions start/update/handoff/resume by another agent; project tools; related/timeline/retrieve privacy; unlink permissions; consolidate proposals; validation and concurrency; **Streamable HTTP** auth/host/origin/body/session/tools/shutdown; storage failure → tool error |
| resume.test.ts | project resolution (exact, phrase, hyphen, typo, ambiguity, unknown), handoff parsing, no-handoff case, commits/files since handoff, uncommitted changes, recommendations with evidence and dedupe, context defaults, interrupted detection and recovery |
| embeddings.test.ts | **plumbing only (stub vectors)**: fusion, caching, model switching; non-local endpoint refused |

Last run (2026-12-01): 148 tests, 148 pass, 0 fail, 0 skipped. Typecheck clean. Real-client checks: Codex CLI 0.172.0 (MCP writes, cross-provider resume/handoff).
Not covered by automated tests: real embedding model quality, real Claude Code/Codex clients, sync on two physical devices / real network (pairing and background sync were run manually with two installations on one machine), UI interactions beyond graph-core logic (graph UI was verified manually in a browser, see STATUS.md).
