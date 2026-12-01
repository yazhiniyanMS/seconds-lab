# Semantic search

Optional and local. Disabled until a model is chosen; nothing is downloaded automatically.

```bash
node bin/brain.js model list
```
```bash
node bin/brain.js model pull nomic-embed-text
```
```bash
node bin/brain.js model use nomic-embed-text
```
```bash
node bin/brain.js embed
```

* **Runtime**: Ollama on loopback (`127.0.0.1:11434`). Non-loopback endpoints are refused.
* **What is embedded**: every indexed item (neuron, document chunk) as `title › heading path` + body (≤ 6,000 chars).
  Task prefixes are applied per model (`search_document:` / `search_query:` for nomic).
* **Storage**: `embeddings(ref, model, hash, dim, vec)` in the device-local index (never synced). Vectors are
  re-created on each device.
* **Incremental**: an item is embedded only when its text hash changes; deleted items are pruned. Resumable after
  interruption; Ctrl-C (CLI) or Cancel (UI) aborts cleanly; batches that fail are retried on the next run; three
  consecutive failures stop the job with the error.
* **Versioning/migration**: vectors are keyed by model name; if the local model's digest changes, its vectors are
  discarded and rebuilt. Switching models embeds under the new key; `brain model prune` / "Remove vectors of other
  models" frees the old ones.
* **Background**: `brain ui` / `brain watch` re-embed changed items automatically when a model is active; the UI shows
  progress (Settings → Semantic search).
* **Query**: brute-force cosine over an in-memory matrix (rebuilt when vectors change); query vectors cached.

Measured scan latency (random vectors, query embedding excluded; `bench/semantic-bench.ts`):

| Dims | Vectors | First query (incl. matrix load) | Query median | Matrix size |
|---|---|---|---|---|
| 384 | 10000 | 27 ms | 6.5 ms | 15 MB |
| 384 | 25000 | 66 ms | 16.3 ms | 37 MB |
| 384 | 100000 | 255 ms | 69.3 ms | 146 MB |
| 768 | 10000 | 35 ms | 10 ms | 29 MB |
| 768 | 25000 | 79 ms | 25.7 ms | 73 MB |
| 768 | 100000 | 326 ms | 106.6 ms | 293 MB |
Query embedding with a local model takes ~5–8 ms on this machine (Apple M5 Pro; included in the p50 figures in
RETRIEVAL_EVALUATION.md). Beyond ~100k items an approximate index (HNSW) would be needed; not implemented.
