# PatchProof architecture

PatchProof turns a proposed TypeScript diff into auditable context and test
obligations. The graph is the retrieval engine, not a visualization artifact.

## Workspace boundaries

- `packages/analyzer`: deterministic TypeScript repository and diff analysis.
- `packages/hydradb`: graph persistence and bounded traversal queries.
- `apps/api`: ingestion and patch-analysis HTTP API.
- `apps/web`: focused patch review interface.
- `evals`: reproducible fixtures, baselines, and metrics.
- `infra`: local HydraDB runtime and helper scripts.

All packages exchange values through `@patchproof/shared`. Graph facts must carry
stable IDs, confidence, and source locations. Unresolved dynamic behavior is
reported as unsupported rather than inferred as fact.

## Primary flow

1. Analyze a repository into files, symbols, calls, imports, config reads,
   entrypoints, and tests.
2. Persist deterministic nodes and edges in HydraDB.
3. Map changed diff ranges to symbols.
4. Run bounded reverse traversals from each changed symbol.
5. Rank affected entrypoints, context, and tests while retaining full paths.
6. Return a patch contract that the UI can inspect and the evaluation harness
   can score.

## Product constraints

- TypeScript repositories only for the hackathon MVP.
- Exact or conservative static edges only; uncertain edges are labeled.
- Traversals are bounded and results are limited.
- Every obligation includes a source-backed path.
- No path means no claim.

