# BrainOS — local-first personal memory OS

A permanent, portable second brain that any AI agent can use through MCP, while your knowledge stays
plain Markdown files in a folder you own.

* **Vault** — Markdown + YAML frontmatter. Readable with any editor. Sync it with Syncthing/iCloud/git.
* **Neurons** — atomic memories with type, provenance, confidence, importance, validity, privacy and typed links.
* **Knowledge graph** — interactive, filterable graph of real neurons: global/project/person/topic views, timeline, evidence-based discovery.
* **Hybrid retrieval** — SQLite FTS5 (BM25 + stemming) + graph proximity + entity matching + importance/recency/confidence,
  optional local semantic embeddings (Ollama). Unrelated queries return nothing.
* **Context engine** — tiered (T0–T4), budgeted, deduplicated context packages with per-item reasons.
* **MCP server** — 38 tools over stdio and Streamable HTTP, permission-scoped per agent, attributed, audited; verified with Codex CLI.
* **Projects** — status, tasks, decisions, session handoffs, read-only git, evidence-based manuals with freshness tracking.
* **Inbox** — rule-based extraction, duplicate/conflict detection, consolidation; agents propose, you approve.
* **Health, sync conflicts, backups** — reports and suggestions; nothing is silently deleted.
* **CLI, local API, desktop UI** (browser-based, served locally).

Requires Node.js ≥ 24 (runs TypeScript directly; no build step).

```bash
npm install
```

```bash
node bin/brain.js init ~/BrainVault
```

```bash
node bin/brain.js ui
```

See `docs/USER_GUIDE.md` for the full command list, `docs/MCP_SETUP.md` to connect Claude Code / Codex,
`docs/SYNC.md` for multi-device setup, `docs/KNOWLEDGE_GRAPH.md` for the graph, `ARCHITECTURE.md` and `SECURITY.md` for internals.
Try it with sample data: `node examples/create-demo-vault.ts /tmp/demo-vault`.
