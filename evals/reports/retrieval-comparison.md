# PatchProof retrieval comparison

All methods use the same **2000-character** and **500-token** context caps, with at most **3 tests**. Graph traversal depth is **4**; direct-reference traversal is fixed at depth 1.

Analyzer output: **61 nodes**, **133 edges** at revision `checkout-webhook-fixture`.

| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths | Latency ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lexical-bm25 | 61.1% | 62.5% | 50.0% | 93.1% | 12.5% | 23031 | 2815 | n/a | 4.069 |
| direct-reference | 48.6% | 50.0% | 100.0% | 23.6% | 0.0% | 11846 | 1435 | 32/32 | 7.892 |
| graph | 58.3% | 59.7% | 91.7% | 62.5% | 0.0% | 16770 | 2053 | 151/151 | 8.348 |
| hybrid | 61.1% | 62.5% | 91.7% | 66.7% | 0.0% | 22462 | 2736 | 151/151 | 12.190 |
| graph-no-test-edges | 58.3% | 59.7% | 100.0% | 0.0% | 0.0% | 16770 | 2053 | 131/131 | 7.604 |

The hybrid applies reciprocal-rank fusion (k=60) to complete graph and lexical context rankings, then selects under the shared budget. It retains graph evidence and test obligations; only when the analyzer reports unsupported changes and graph returns no test does it admit one lexical test.

The ablation removes all edges originating at test nodes, isolating test-coverage evidence. Metrics are reported without asserting that graph retrieval wins every measure.

A scenario with zero claimed paths indicates that its diff could not seed a traversable analyzer symbol; the JSON report exposes `changedSymbolCount`, `unsupportedChangeCount`, and `graphExecuted` per scenario.
