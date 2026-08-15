# PatchProof real-world retrieval evaluation

Benchmark: **patchproof-valibot-history-v1** from [https://github.com/open-circle/valibot.git](https://github.com/open-circle/valibot) (MIT, pin `f30bd4a0a870f9cf17509cbbe7e77f8cf2be2837`).

All methods use the same **12000-character**, **3000-token**, and **3-test** limits. Graph depth is **4** and direct reference is depth 1.

## Positive historical patches

| Method | File recall | Test precision | Test recall |
| --- | ---: | ---: | ---: |
| lexical-bm25 | 75.0% | 50.0% | 100.0% |
| direct-reference | 75.0% | 75.0% | 62.5% |
| graph | 75.0% | 66.7% | 75.0% |
| hybrid | 75.0% | 66.7% | 75.0% |
| graph-no-test-edges | 75.0% | 100.0% | 0.0% |

## Negative controls

Recall is intentionally not defined for empty ground-truth sets. False-positive rates report whether a documentation/CI-only patch retrieved any TypeScript context or test.

| Method | Positive file recall | Positive test precision | Positive test recall | Negative context FP | Negative test FP | Negative any FP | Explicit disconnected hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lexical-bm25 | 75.0% | 50.0% | 100.0% | 100.0% | 100.0% | 100.0% | 0.0% |
| direct-reference | 75.0% | 75.0% | 62.5% | 0.0% | 0.0% | 0.0% | 0.0% |
| graph | 75.0% | 66.7% | 75.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| hybrid | 75.0% | 66.7% | 75.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| graph-no-test-edges | 75.0% | 100.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |

## Materialized base analyses

Across scenario revisions the evaluator indexed **17007 files** / **43751999 characters** and built **60571 nodes** / **239928 edges**. Counts include repeated files across independent base revisions.

| Scenario | Kind | Base | Corpus files | Graph nodes | Graph edges | Preparation ms |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| coding-agents-blog-post | negative | `0058a026` | 2461 | 8778 | 34679 | 0.000 |
| comparison-guide-metadata | negative | `4c970739` | 2461 | 8778 | 34679 | 0.000 |
| json-pointer-definition-refs | positive | `15456191` | 2412 | 8578 | 34044 | 0.000 |
| prototype-colliding-keys | positive | `752c6369` | 2413 | 8583 | 34059 | 0.000 |
| stable-word-segmenter-cache-key | positive | `1f9b1833` | 2413 | 8582 | 34056 | 0.000 |
| stringify-json-preserves-input | positive | `17d23a47` | 2430 | 8664 | 34285 | 0.000 |
| workflow-token-permissions | negative | `bb37968d` | 2417 | 8608 | 34126 | 0.000 |

Timing mode: **deterministic**. Clocks are fixed at zero so committed reports are byte-deterministic; structural work counts remain measured.
