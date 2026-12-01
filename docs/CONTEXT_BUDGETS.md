# Context budgets

| Preset | Budget | Max tier | Memories | Doc chunks | Manuals | History | Graph hops | Notes |
|---|---|---|---|---|---|---|---|---|
| minimal | 800 | T2 | 6 | 0 | 0 | 0 | 0 | status + key decisions |
| balanced | 2,500 | T3 | 12 | 4 | 2 | 0 | 1 | default |
| engineering | 6,000 | T4 | 20 | 10 | 4 | 1 | 1 | excludes `personal` |
| research | 10,000 | T3 | 30 | 20 | 6 | 0 | 2 | broad recall |
| deep | 12,000 | T4 | 30 | 16 | 6 | 3 | 2 | includes superseded |
| historical | 6,000 | T4 | 15 | 4 | 1 | 6 | 1 | includes superseded |
| custom | any | any | any | any | any | any | 0–3 | per request, or saved via UI / `PUT /api/context/presets` (stored in `system/settings.yaml`) |

Every field can be overridden per request (`budget, maxTier, maxNeurons, maxChunks, maxManuals, maxHistory,
graphDepth, excludeCategories, include, exclude`). Categories: preferences, constraints, overview, status, memories,
decisions, tasks, related, docs, manuals, history, personal.

## Token estimation
`estimateTokens(s) = max(ceil(chars/4), ceil(words × 1.3))` — an approximation for English prose and code; it is not a
model tokenizer and the package says so (`tokenizer` field). No tokenizer for a specific model is bundled
(they are model- and vendor-specific); callers with an exact tokenizer should keep a safety margin.

## Guarantee
The tiers are filled to 90% of the budget; after rendering, the lowest-value items (deepest tier, lowest score; never
user-added items or constraints first) are removed until the rendered package's estimate is ≤ budget. Tested for every
preset at budgets 300, 1,200 and default (`test/context*.test.ts`).
