# PatchProof evaluations

This package compares patch-context and owed-test retrieval against the immutable
checkout/webhook fixture. It runs the production deterministic analyzer and
production in-memory HydraDB traversal alongside lexical and direct-reference
baselines; no live HydraDB service is required.

## Commands

From `evals/`:

```sh
npm run typecheck
npm test
npm run evaluate
npm run evaluate:pareto
npm run evaluate:real-world
```

The evaluator defaults to `../fixtures/checkout-webhook-service`, a 2,000-character
and 500-token context budget, three predicted tests, and writes
`retrieval-comparison.json` plus `retrieval-comparison.md` to `evals/reports/`.
Override these with `--fixture`, `--scenarios`, `--output`, `--budget`,
`--token-budget`, and `--max-tests`.

A single fixed budget cannot separate a retrieval method's quality from how
much context it was allowed to spend. `npm run evaluate:pareto` runs the same
production analyzer/traversal comparison (`evaluateComparison`) at four
predeclared, strictly ascending budget points — 1000/250, 2000/500, 4000/1000,
and 8000/2000 characters/tokens — while holding `maxTests` and graph depth
identical at every point. It writes `pareto-comparison.json` and
`pareto-comparison.md`. Override the fixture/scenarios/output/max-tests with
the same flags as `evaluate`, override the swept points with
`--budget-points "1000/250,2000/500,4000/1000,8000/2000"`, and pass `--measure`
to additionally capture non-deterministic wall-clock latency (omitted from the
default committed report so it stays byte-deterministic).

The real-world command requires the pinned Valibot objects acquired first:

```sh
node ../benchmarks/real-world/scripts/acquire.mjs
npm run evaluate:real-world
```

It materializes each historical base revision independently, indexes and analyzes
that exact tree, maps its historical patch, then applies the same 12,000-character,
3,000-token, and three-test caps to every method. Its committed report separates
four positive fixes from three documentation/CI controls. Empty negative sets do
not receive synthetic recall values; the report uses any-context, any-test, and
explicit-disconnected false-positive rates instead.

## Metrics contract

Comparison reports use schema version `2.0`. Scenario ordering and tie-breaking are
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
| `pathValidity` | Graph paths whose node sequence and edge endpoints exist in analyzer output. Non-graph methods report `unavailable`. |

Precision and recall for an empty expected or predicted set use a value of `1`.
Aggregate quality metrics are unweighted macro averages across scenarios.

**Honest framing of test-selection evidence.** `owedTestPrecision` and
`owedTestRecall` compare retrieved tests against the maintainer-changed test
set for each fixture scenario. That set is curated ground truth about which
tests accompanied a change, not a dynamically executed fault-detection oracle;
this evaluation does not run any test and cannot claim to detect faulty
changes. `pathValidity` confirms that a claimed graph evidence path's node
sequence and edge endpoints structurally exist in analyzer output — a
**positive witness** that a dependency edge is real. It is not proof that
tests or files *outside* a retrieved path are safe to omit; a valid path only
supports the tests and context it actually names.

## Compared methods

| Method | Definition |
| --- | --- |
| `lexical-bm25` | Deterministic BM25-style term frequency/inverse document frequency ranking. |
| `direct-reference` | Analyzer graph traversal over incoming references at depth 1. |
| `graph` | In-memory HydraDB traversal over incoming references at depth 4. |
| `hybrid` | Reciprocal-rank fusion (`k=60`) over graph and lexical context rankings; graph evidence/tests are retained, with one lexical test admitted only for an unsupported diff with no graph test. |
| `graph-no-test-edges` | Graph ablation with test-origin coverage edges removed. |

All methods receive identical character/token caps. Changed files are admitted
first for graph methods; remaining context follows graph evidence scores. The
reports retain losing metrics rather than filtering or rewriting them.

Hybrid context uses standard reciprocal-rank fusion rather than a weighted score
tuned to this fixture. Both methods contribute `1 / (60 + rank)` and ties break
by path. Lexical tests cannot displace test obligations that graph traversal
identifies as directly reachable from the changed symbols — those obligations
are positive witnesses of a dependency edge, not a claim that every other test
is provably unaffected. Analyzer mapping diagnostics and graph evidence paths
pass through unchanged.

The JSON includes `changedSymbolCount`, `unsupportedChangeCount`, and
`graphExecuted` for every scenario. `graphExecuted` is true only when traversal
returns at least one analyzer-backed evidence path. This makes unsupported diffs,
such as changes to declarations the analyzer does not model, explicit.
