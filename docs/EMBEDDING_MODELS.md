# Embedding models

| Model | Download | Dims | Context | License | Status here |
|---|---|---|---|---|---|
| **nomic-embed-text** (v1.5, 137M) | ~274 MB | 768 | 8,192 tok | Apache-2.0 | installed, calibrated, evaluated |
| **all-minilm** (L6-v2, 23M) | ~46 MB | 384 | 256 tok | Apache-2.0 | installed, calibrated, evaluated |
| mxbai-embed-large (335M) | ~670 MB | 1024 | 512 tok | Apache-2.0 | profile only (uncalibrated) |
| bge-m3 (567M) | ~1.2 GB | 1024 | 8,192 tok | MIT | profile only (uncalibrated) |

**Runtime choice: Ollama.** Runs on macOS Apple Silicon (Metal), Linux and Windows with CPU fallback, offline,
manages model files and digests, and exposes a local HTTP API — no native addon or Python in this app. Alternative
considered: in-process ONNX (transformers.js/onnxruntime-node): fewer moving parts for users without Ollama, but adds
~100 MB of native dependencies; kept as a future provider behind the same `EmbeddingProvider` interface.

**Calibration** (`bench/calibrate.ts`, measured): cosine of the best match for queries with no relevant knowledge
vs. cosine of known relevant pairs.

| Model | Unrelated best (max) | Relevant p25 / median | Floor / high used |
|---|---|---|---|
| nomic-embed-text | 0.585 | 0.638 / 0.732 | 0.59 / 0.76 |
| all-minilm | 0.393 | 0.437 / 0.528 | 0.40 / 0.60 |

**Recommendation:** on the evaluation set both reach recall@5 0.914; all-minilm had slightly better precision/MRR and is
6× smaller and faster, but truncates anything beyond 256 tokens (long manual sections). Default suggestion:
**nomic-embed-text** for vaults with long documents, **all-minilm** for small/low-memory machines. Uncalibrated models
use floor 0.3 / high 0.7 until calibrated with `bench/calibrate.ts`.
