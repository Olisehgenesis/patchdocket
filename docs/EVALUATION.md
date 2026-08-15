# PatchDocket Track 2B evaluation

The Track 2B comparison is implemented in `evals/` and uses the 12 immutable
checkout/webhook scenarios. Run it from the repository root:

```sh
npm run build:packages
npm run evaluate -w @patchproof/evals
```

The command analyzes the fixture repository, maps each unified diff to analyzer
symbols, ingests the resulting graph into the same `InMemoryGraphStore` used by
HydraDB tests, and executes production traversal semantics. It compares graph
depth 4 with depth-1 direct references, deterministic lexical/BM25-style
retrieval, and a graph ablation without test-origin coverage edges.

The production-oriented hybrid uses standard reciprocal-rank fusion (`k=60`) to
combine complete graph and lexical context rankings before enforcing the same
budgets. It preserves graph evidence paths and the test obligations graph
traversal identifies as directly reachable from changed symbols — those are
positive witnesses of a dependency edge, not proof that tests outside the
returned set are safe to omit. If the analyzer reports unsupported changes and
graph returns no test obligation, hybrid admits only the highest-ranked
lexical test rather than filling every available test slot. Supported changes
do not receive an unproven test fallback, and non-TypeScript patches receive no
lexical code fallback.
Every method uses the same character and token caps. Reports include affected
file/symbol recall, owed-test precision/recall, disconnected-hit rate, context
size, evidence-path validity, and measured retrieval latency. JSON and Markdown
outputs are written to `evals/reports/`; the report intentionally preserves
metrics where graph retrieval loses.

Per-scenario mapping diagnostics expose changed-symbol and unsupported-change
counts. A graph scenario is marked executed only if production traversal returns
at least one evidence path, so unsupported analyzer inputs are not mislabeled.

`owedTestPrecision`/`owedTestRecall` compare retrieval against each scenario's
curated owed-test set. That set records which tests accompanied a change; it
is not a dynamically executed fault-detection oracle, and no test in this
evaluation is ever run. These metrics show retrieval overlap with maintainer
test-selection history, not proof that a change is or is not faulty.

## Matched-budget Pareto evaluation

A single fixed budget cannot separate a method's retrieval quality from how
much context budget it was given — a method can look stronger only because it
was allowed to return more characters. Run the same production
analyzer/traversal comparison at four predeclared, strictly ascending budget
points instead:

```sh
npm run build:packages
npm run evaluate:pareto -w @patchproof/evals
```

This sweeps 1000/250, 2000/500, 4000/1000, and 8000/2000
character/token budget points, holding `maxTests` (3) and graph traversal
depth (4) identical at every point, exactly as the single-budget comparison
does. It reuses `evaluateComparison` for each point — no benchmark-only
retrieval shortcut is introduced. Outputs are written to
`evals/reports/pareto-comparison.{json,md}`: per-budget tables with the same
recall, precision, disconnected-hit, context-size, and valid-path metrics as
the single-budget report, plus a per-method curve across budgets that shows
where a method's marginal recall gain flattens as budget grows. Latency is
recorded only when the CLI is run with `--measure`; the default committed
report fixes its clock at zero so it stays byte-deterministic.

## Executed real-world history

The Valibot history benchmark executes against seven exact historical base trees,
not the synthetic fixture:

```sh
node benchmarks/real-world/scripts/acquire.mjs
npm run build:packages
npm run evaluate:real-world -w @patchproof/evals
```

The deterministic committed outputs are
`evals/reports/real-world-retrieval.{json,md}`. Four positive fixes report file
recall and owed-test precision/recall. Three documentation/CI controls have empty
source/test truth, so they report false-positive retrieval and disconnected hits
instead of assigning an artificial recall score.

All five methods use 12,000 characters, 3,000 tokens, and at most three tests.
Each scenario runs the production analyzer at its full base SHA. Across the seven
independent revisions, the run indexes 17,007 files / 43,751,999 characters and
constructs 60,571 graph nodes / 239,928 edges (repeated files count once per
revision).

Committed reports fix clocks at zero for byte reproducibility. Pass `--measure`
to capture local preparation and retrieval timings in a non-reproducible run.
