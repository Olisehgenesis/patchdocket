# PatchProof Pareto budget evaluation

Sweeps **4 predeclared budget points** — 1000c / 250t, 2000c / 500t, 4000c / 1000t, 8000c / 2000t — holding **3-test** and **graph depth 4** limits identical at every point. This isolates the effect of context-length budget from every other retrieval variable, which a single-budget comparison cannot do.

Analyzer output: **61 nodes**, **181 edges** at revision `checkout-webhook-fixture`.

Timing mode: **deterministic**. Clocks are fixed at zero so committed reports are byte-deterministic; every other metric is measured from production analyzer and traversal output.

## Per-budget comparison

### Budget: 1000c / 250t

| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lexical-bm25 | 37.5% | 38.9% | 52.8% | 97.2% | 12.5% | 8612 | 1037 | n/a |
| direct-reference | 37.5% | 38.9% | 91.7% | 40.3% | 0.0% | 8612 | 1037 | 45/45 |
| graph | 37.5% | 38.9% | 83.3% | 70.8% | 0.0% | 8612 | 1037 | 170/170 |
| hybrid | 37.5% | 38.9% | 83.3% | 75.0% | 0.0% | 8612 | 1037 | 170/170 |
| graph-no-test-edges | 37.5% | 38.9% | 100.0% | 0.0% | 0.0% | 8612 | 1037 | 147/147 |

### Budget: 2000c / 500t

| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lexical-bm25 | 61.1% | 62.5% | 50.0% | 93.1% | 12.5% | 23031 | 2815 | n/a |
| direct-reference | 58.3% | 59.7% | 91.7% | 40.3% | 0.0% | 14683 | 1774 | 45/45 |
| graph | 63.9% | 65.3% | 83.3% | 70.8% | 0.0% | 17498 | 2122 | 170/170 |
| hybrid | 63.9% | 65.3% | 83.3% | 75.0% | 0.0% | 22518 | 2742 | 170/170 |
| graph-no-test-edges | 63.9% | 65.3% | 100.0% | 0.0% | 0.0% | 17498 | 2122 | 147/147 |

### Budget: 4000c / 1000t

| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lexical-bm25 | 97.2% | 97.2% | 44.4% | 84.7% | 8.3% | 45390 | 5456 | n/a |
| direct-reference | 70.8% | 72.2% | 91.7% | 40.3% | 0.0% | 19386 | 2323 | 45/45 |
| graph | 84.7% | 86.1% | 83.3% | 70.8% | 0.0% | 34018 | 4092 | 170/170 |
| hybrid | 100.0% | 100.0% | 83.3% | 75.0% | 0.0% | 44670 | 5356 | 170/170 |
| graph-no-test-edges | 84.7% | 86.1% | 100.0% | 0.0% | 0.0% | 34018 | 4092 | 147/147 |

### Budget: 8000c / 2000t

| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lexical-bm25 | 100.0% | 100.0% | 38.9% | 76.4% | 62.5% | 91188 | 10944 | n/a |
| direct-reference | 70.8% | 72.2% | 91.7% | 40.3% | 0.0% | 19386 | 2323 | 45/45 |
| graph | 87.5% | 88.9% | 83.3% | 70.8% | 0.0% | 38309 | 4600 | 170/170 |
| hybrid | 100.0% | 100.0% | 83.3% | 75.0% | 50.0% | 91188 | 10944 | 170/170 |
| graph-no-test-edges | 87.5% | 88.9% | 100.0% | 0.0% | 0.0% | 38309 | 4600 | 147/147 |

## Method curves across budget (the Pareto frontier)

Each method's own recall/context/valid-path trend as the budget grows, holding method, max-test count, and graph depth fixed. This is the direct evidence for whether a method's gains track more context budget rather than retrieval quality, and lets a reader identify the budget at which a method's marginal recall gain flattens.

### lexical-bm25

| Budget | File recall | Test recall | Disconnected hits ↓ | Characters | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1000c / 250t | 37.5% | 97.2% | 12.5% | 8612 | n/a |
| 2000c / 500t | 61.1% | 93.1% | 12.5% | 23031 | n/a |
| 4000c / 1000t | 97.2% | 84.7% | 8.3% | 45390 | n/a |
| 8000c / 2000t | 100.0% | 76.4% | 62.5% | 91188 | n/a |

### direct-reference

| Budget | File recall | Test recall | Disconnected hits ↓ | Characters | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1000c / 250t | 37.5% | 40.3% | 0.0% | 8612 | 45/45 |
| 2000c / 500t | 58.3% | 40.3% | 0.0% | 14683 | 45/45 |
| 4000c / 1000t | 70.8% | 40.3% | 0.0% | 19386 | 45/45 |
| 8000c / 2000t | 70.8% | 40.3% | 0.0% | 19386 | 45/45 |

### graph

| Budget | File recall | Test recall | Disconnected hits ↓ | Characters | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1000c / 250t | 37.5% | 70.8% | 0.0% | 8612 | 170/170 |
| 2000c / 500t | 63.9% | 70.8% | 0.0% | 17498 | 170/170 |
| 4000c / 1000t | 84.7% | 70.8% | 0.0% | 34018 | 170/170 |
| 8000c / 2000t | 87.5% | 70.8% | 0.0% | 38309 | 170/170 |

### hybrid

| Budget | File recall | Test recall | Disconnected hits ↓ | Characters | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1000c / 250t | 37.5% | 75.0% | 0.0% | 8612 | 170/170 |
| 2000c / 500t | 63.9% | 75.0% | 0.0% | 22518 | 170/170 |
| 4000c / 1000t | 100.0% | 75.0% | 0.0% | 44670 | 170/170 |
| 8000c / 2000t | 100.0% | 75.0% | 50.0% | 91188 | 170/170 |

### graph-no-test-edges

| Budget | File recall | Test recall | Disconnected hits ↓ | Characters | Valid paths |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1000c / 250t | 37.5% | 0.0% | 0.0% | 8612 | 147/147 |
| 2000c / 500t | 63.9% | 0.0% | 0.0% | 17498 | 147/147 |
| 4000c / 1000t | 84.7% | 0.0% | 0.0% | 34018 | 147/147 |
| 8000c / 2000t | 87.5% | 0.0% | 0.0% | 38309 | 147/147 |
