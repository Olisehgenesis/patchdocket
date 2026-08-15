# PatchProof Track 2B evaluation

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
Every method uses the same character and token caps. Reports include affected
file/symbol recall, owed-test precision/recall, disconnected-hit rate, context
size, evidence-path validity, and measured retrieval latency. JSON and Markdown
outputs are written to `evals/reports/`; the report intentionally preserves
metrics where graph retrieval loses.

Per-scenario mapping diagnostics expose changed-symbol and unsupported-change
counts. A graph scenario is marked executed only if production traversal returns
at least one evidence path, so unsupported analyzer inputs are not mislabeled.
