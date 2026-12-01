# Retrieval evaluation

```bash
node bench/retrieval-eval.ts --misses
```
```bash
node bench/calibrate.ts
```

Dataset: `bench/retrieval-dataset.ts` — hand-written memories for three projects, people with aliases, personal facts,
a superseded decision, a contradiction pair, a constraint, three manuals and a handoff, plus 150 generated distractor
notes from unrelated hobbies. Queries are labelled with the memories a correct system should return; "unrelated"
queries should return nothing. Categories: factual, paraphrase (little keyword overlap), project, decision, history,
alias, entity/relationship, manual, handoff, contradiction, constraint, unrelated.

Metrics: recall@5, hit@1, MRR, precision@5 (relevant in top 5 / min(5, returned)), context recall (expected items
present in a `balanced` context package), unrelated queries that returned anything, latency (p50/p95 per query,
including query embedding by the local model).

## Results (latest run, real local models via Ollama)

| Configuration | Recall@5 | Hit@1 | MRR | Precision@5 | Context recall | Unrelated queries with results | p50 | p95 |
|---|---|---|---|---|---|---|---|---|
| keyword (FTS + entity + graph) | 0.828 | 0.828 | 0.845 | 0.796 | 0.845 | 0/4 | 0.3 ms | 1.5 ms |
| hybrid + nomic-embed-text | 0.914 | 0.862 | 0.897 | 0.729 | 0.931 | 0/4 | 8.5 ms | 14 ms |
| semantic only (nomic-embed-text) | 0.862 | 0.862 | 0.879 | 0.811 | 0.897 | 0/4 | 10.1 ms | 14.9 ms |
| hybrid + all-minilm | 0.914 | 0.897 | 0.931 | 0.776 | 0.966 | 0/4 | 5.1 ms | 7.4 ms |
| semantic only (all-minilm) | 0.862 | 0.897 | 0.914 | 0.907 | 0.931 | 0/4 | 5.2 ms | 7 ms |

By category (recall@5; for "unrelated": share of queries correctly returning nothing):

| Category | keyword (FTS + entity + graph) | hybrid + nomic-embed-text | semantic only (nomic-embed-text) | hybrid + all-minilm | semantic only (all-minilm) |
|---|---|---|---|---|---|
| factual | 1 | 1 | 1 | 1 | 1 |
| paraphrase | 0.5 | 0.722 | 0.667 | 0.778 | 0.667 |
| project | 1 | 1 | 1 | 1 | 1 |
| decision | 1 | 1 | 0.5 | 1 | 1 |
| history | 1 | 1 | 1 | 1 | 1 |
| alias | 1 | 1 | 1 | 1 | 1 |
| entity | 1 | 1 | 1 | 1 | 1 |
| manual | 0.833 | 1 | 1 | 0.833 | 0.833 |
| handoff | 1 | 1 | 1 | 1 | 1 |
| contradiction | 1 | 1 | 1 | 1 | 0.5 |
| constraint | 1 | 1 | 1 | 1 | 1 |
| unrelated | 1 | 1 | 1 | 1 | 1 |

Dataset: 180 memories, 4 documents, 33 queries. darwin arm64 node v26.13.0, 2026-12-01. Embedding the whole dataset: nomic-embed-text 1898 ms, all-minilm 843 ms.
## How the numbers changed (all measured on this dataset)
| Step | Keyword R@5 / P@5 / unrelated | Hybrid+nomic R@5 / P@5 / unrelated |
|---|---|---|
| Initial (guessed calibration) | 0.879 / 0.738 / 3 of 4 | 0.879 / 0.316 / 4 of 4 |
| Measured calibration, relative margin, coverage-scaled lexical | 0.793 / 0.796 / 1 of 4 | 0.879 / 0.729 / 1 of 4 |
| Template help text no longer indexed | 0.793 / 0.796 / 0 of 4 | 0.879 / 0.729 / 0 of 4 |
| Direct neighbours of named entities as candidates | 0.828 / 0.796 / 0 of 4 | 0.914 / 0.729 / 0 of 4 |

One label was corrected during evaluation (a "chess" query expected nothing, but the distractors legitimately
contain chess notes; it was replaced with a topic that is absent).

## Known misses (from `--misses`)
* "how should I write my git history" → the commit-style preference: no lexical overlap and below the semantic floor.
* "why did the disk fill up with preview images" (nomic): relevant cosine below the calibrated floor; all-minilm finds one.
* "what happens when a vendor API call fails": finds the retry decision but not the contradicting fact at top-5.

## Limitations
Small, author-written dataset (risk of over-fitting the gates); English only; no real user queries. Treat the
numbers as regression baselines, not as general quality claims.
