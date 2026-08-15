# PatchProof retrieval comparison

All methods use the same **2000-character** and **500-token** context caps, with at most **3 tests**. Graph traversal depth is **4**; direct-reference traversal is fixed at depth 1.

Analyzer output: **61 nodes**, **181 edges** at revision `checkout-webhook-fixture`.

| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths | Latency ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lexical-bm25 | 61.1% | 62.5% | 50.0% | 93.1% | 12.5% | 23031 | 2815 | n/a | 5.138 |
| direct-reference | 58.3% | 59.7% | 91.7% | 40.3% | 0.0% | 14683 | 1774 | 45/45 | 8.887 |
| graph | 63.9% | 65.3% | 83.3% | 70.8% | 0.0% | 17498 | 2122 | 170/170 | 10.767 |
| hybrid | 63.9% | 65.3% | 83.3% | 75.0% | 0.0% | 22518 | 2742 | 170/170 | 14.180 |
| graph-no-test-edges | 63.9% | 65.3% | 100.0% | 0.0% | 0.0% | 17498 | 2122 | 147/147 | 8.733 |

The hybrid applies reciprocal-rank fusion (k=60) to complete graph and lexical context rankings, then selects under the shared budget. It retains graph evidence and test obligations, suppresses lexical fallback for non-TypeScript patches, and admits at most one lexical test only for unsupported TypeScript changes.

The ablation removes all edges originating at test nodes, isolating test-coverage evidence. Metrics are reported without asserting that graph retrieval wins every measure.

A scenario with zero claimed paths indicates that its diff could not seed a traversable analyzer symbol; the JSON report exposes `changedSymbolCount`, `unsupportedChangeCount`, and `graphExecuted` per scenario.
