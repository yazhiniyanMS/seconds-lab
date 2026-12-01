# Memory intelligence (M9)

Everything below only creates **Memory Inbox proposals** with a reason and evidence. Nothing changes your memories
until you approve. Pairs that are already linked, already pending, or were decided before (approved or rejected) are
never proposed again.

## Extraction

* **Rules** (always on, `src/inbox/extract.ts`): labelled lines (`Decision:`, `Lesson:`, `Goal:` …), "I prefer", todos.
* **Local model** (optional, `src/memory/llm-extract.ts`): a chat model in Ollama on this machine. Nothing leaves the device.
  ```bash
  brain model pull qwen2.5:1.5b
  ```
  ```bash
  brain model extractor qwen2.5:1.5b
  ```
  ```bash
  brain inbox process --llm
  ```
  The Memory Inbox has a "local model" checkbox next to *Process inbox/raw*.
* The model must return the **exact source sentence** for each memory (structured output, temperature 0). Candidates
  whose quote is not found in the note are dropped, so the model can rephrase but not invent. The quote gives the
  line number used as evidence (`source_ref`).
* Model candidates get confidence 0.6, origin `inferred`, provenance `agent: extract:<model>`. Ones restating a rule
  hit are dropped. If the model is unreachable the rules still run and the error is reported.

Measured (bench/memory-intel-eval.ts → bench/results/memory-intel.json, 3 labelled notes, qwen2.5:1.5b on this Mac):
recall 0.9 (9/10 labelled memories), 1 unlabelled extra ("The weather has been awful"), 1 invented quote dropped,
about 2 s per note. A prompt variant asking for "every sentence" added noise without improving recall and was reverted.
Small models miss some third-person statements. Larger models were not evaluated.

## Relationship suggestions

`brain inbox suggest` or **Suggest links & fixes** in the Memory Inbox. Three signals, best one per pair:

| Signal | Rule | Relationship |
|---|---|---|
| mention | a memory's text names an entity memory (title or alias, whole words; ambiguous names skipped) | `references` |
| semantic | embedding cosine ≥ floor, top 3 neighbours per memory, near-duplicates excluded | `related_to` |
| lexical | IDF-weighted shared content words ≥ 0.3, ≥ 2 shared terms, near-duplicates excluded | `related_to` |

Semantic floors (neuron to neuron, with the same document prefix the index uses), measured on 20 memories in 5 topics:

| Model | Related p50 | Unrelated p99 / max | Floor | Precision | Recall |
|---|---|---|---|---|---|
| nomic-embed-text | 0.601 | 0.639 / 0.664 | **0.68** | 1.00 | 0.10 |
| all-minilm | 0.213 | 0.248 / 0.311 | **0.32** | 1.00 | 0.23 |

The floors favour precision: you review every proposal, so a wrong link costs more than a missed one. Mentions and
lexical overlap catch most links. An unknown model uses 0.75. Semantic scoring is brute force and is skipped above
4,000 memories (use `--project`).

## Contradictions

Two active `fact` / `preference` / `decision` memories with the same `entity`, titles sharing at least half their
words, and different content → proposal "newer may replace older". Approve: the older is marked superseded.
**Reject: both stay active, unchanged.** Rewordings of the same statement go to consolidation instead.

## Consolidation

`brain inbox consolidate`: near-duplicate clusters (word-trigram Jaccard ≥ 0.6, same type) → merge proposals. Now uses
candidate pairs from shared shingles instead of comparing every pair.

## Not done

* No automatic three-way merge of conflicting content; no LLM verification of contradictions.
* Extraction from chat transcripts / email is the same text path; there are no source-specific parsers.
* Evaluation sets are small (3 notes, 20 memories); treat the numbers as smoke-level evidence.
