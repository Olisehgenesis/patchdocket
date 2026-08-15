# PatchProof evaluations

This package evaluates patch-context and owed-test retrieval against the immutable
checkout/webhook fixture. The included baseline is intentionally lexical: it
provides a reproducible floor for graph-based PatchProof implementations.

## Commands

From `evals/`:

```sh
npm run typecheck
npm test
npm run evaluate
```

The evaluator defaults to `../fixtures/checkout-webhook-service`, a 2,000-character
context budget, three predicted tests, and writes JSON plus Markdown to
`evals/reports/`. Override these with `--fixture`, `--scenarios`, `--output`,
`--budget`, and `--max-tests`.

## Metrics contract

Reports use schema version `1.0`. Scenario ordering and tie-breaking are
lexicographic. Given a report object (including its measured latency), JSON and
Markdown serialization are byte-deterministic.

| Field | Definition |
| --- | --- |
| `affectedContextRecallAtBudget` | Macro recall over the union of ground-truth affected file and symbol identities retrieved within the character budget. |
| `affectedFileRecallAtBudget` | Ground-truth affected files present in selected context divided by all affected files. |
| `affectedSymbolRecallAtBudget` | Ground-truth affected symbols declared by selected context files divided by all affected symbols. |
| `owedTestPrecision` | Ground-truth owed tests among predicted tests divided by predicted tests. |
| `owedTestRecall` | Predicted ground-truth owed tests divided by all owed tests. |
| `disconnectedHitRate` | Explicit negative files retrieved as context or tests divided by all explicit negatives; lower is better. |
| `characters` / `tokens` | Exact UTF-16 string length and lexical token count for selected context. |
| `latencyMs` | Wall-clock retrieval and scoring latency; aggregate latency is the sum. |
| `pathValidity` | Placeholder contract for evidence-path scoring. The lexical baseline reports `unavailable` and claims zero paths. |

Precision and recall for an empty expected or predicted set use a value of `1`.
Aggregate quality metrics are unweighted macro averages across scenarios.
