# Graph schema and query rationale

PatchDocket models code as a property graph because the question it answers is
relational: "what can reach this changed symbol, and which tests cover those
paths?" HydraDB persists the graph and executes the bounded reverse traversals
used to answer it.

## Nodes

Every node has a deterministic `id`, a `kind`, and a human-readable `label`.
Source-backed nodes also carry `path`, `startLine`, and `endLine`. Optional
metadata stores analyzer facts without changing graph identity.

| Kind | Purpose |
|---|---|
| `repository` | Revision-scoped graph root |
| `file` | Source-file containment and import target |
| `symbol` | Function, class, method, type alias, enum, or other declaration |
| `entrypoint` | Externally reachable application boundary |
| `config` | Environment or configuration value read by code |
| `test` | Test file or runnable test target |
| `patch` | Proposed diff linked to the symbols it changes |

## Edges

Every edge has a deterministic `id`, `kind`, endpoints, confidence, and
optional source evidence.

| Edge | Meaning |
|---|---|
| `CONTAINS`, `DECLARES` | Repository/file ownership and declarations |
| `CALLS`, `IMPORTS` | Static execution and module dependencies |
| `IMPLEMENTS` | Interface or contract realization |
| `EXTENDS` | Class or interface inheritance |
| `REFERENCES_TYPE` | Resolved local, imported, or static-import type use |
| `READS_CONFIG` | Runtime behavior controlled by configuration |
| `DISPATCHES_TO` | Framework or routing boundary to implementation |
| `STARTS_WITH` | Entrypoint to statically resolved startup invocation |
| `REGISTERS` | Startup or route owner registration |
| `COVERS` | Test-to-code evidence |
| `MODIFIES` | Patch-to-symbol mapping |

Deterministic IDs make re-ingestion idempotent. Confidence is retained because
conservative static analysis can distinguish exact edges from explicitly
qualified uncertainty. PatchDocket never upgrades an unresolved dynamic call
into a fact.

## Query shape

Analysis starts at each symbol reached by `(:patch)-[:MODIFIES]->(:symbol)`.
It follows incoming dependency edges such as `CALLS`, `IMPORTS`,
`REFERENCES_TYPE`, `EXTENDS`, `DISPATCHES_TO`, `STARTS_WITH`, and `REGISTERS` to
find affected callers, types, and entrypoints, and follows incoming `COVERS`
edges to find tests. Traversals have a caller-provided maximum depth and
server-side result limit.

Conceptually:

```cypher
MATCH path = (target {id: $changedSymbolId})<-
  [:CALLS|IMPORTS|DISPATCHES_TO|COVERS*1..$maxDepth]-(affected)
RETURN path, affected
LIMIT $resultLimit
```

The production implementation uses HydraDB's native bounded `algo.SSpaths`
procedure once per changed symbol. The invariants are more important than the
surface syntax:

- every obligation includes the complete source-backed path;
- depth and result count are bounded;
- ranking happens over retrieved paths, never over unsupported guesses;
- no path means no impact claim.

## Why HydraDB is meaningful here

A flat index can retrieve text similar to a changed function, but similarity
does not establish that an entrypoint calls it or that a test covers it.
HydraDB stores those explicit relationships, supports reverse and bounded
multi-hop traversal, and preserves the path returned to the reviewer. Durable
local storage also lets repository ingestion and patch analysis run as separate
steps without rebuilding the graph for every patch.

Because the pinned HydraDB query subset does not expose multi-request
transactions, the adapter serializes same-repository ingestion within one API
process and publishes a `RepositoryState` marker only after replacement
completes. Persistent reads bind to that marker's ingestion key and fail closed
if the graph changes. Deployments with multiple API writer processes require
external single-writer coordination.

The hackathon setup uses one local `graph-node` in object-store-local mode.
That is appropriate for a reproducible demo, not a production deployment.
Production HydraDB uses TLS and durable S3-compatible object storage; the local
plaintext and bind-mount configuration is intentionally loopback-only.
