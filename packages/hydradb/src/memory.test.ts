import assert from "node:assert/strict";
import test from "node:test";
import type { RepositoryGraph } from "@patchproof/shared";

import { InMemoryGraphStore } from "./memory.js";

const graph: RepositoryGraph = {
  repositoryId: "repo",
  revision: "abc",
  nodes: [
    { id: "changed", kind: "symbol", label: "changed", location: { path: "src/a.ts", startLine: 1, endLine: 3 } },
    { id: "caller", kind: "entrypoint", label: "caller", location: { path: "src/main.ts", startLine: 1, endLine: 8 } },
    {
      id: "test",
      kind: "test",
      label: "changed test",
      location: { path: "test/a.test.ts", startLine: 1, endLine: 10 },
      metadata: { command: "npm test -- test/a.test.ts" },
    },
  ],
  edges: [
    { id: "calls", kind: "CALLS", from: "caller", to: "changed", confidence: 0.9 },
    { id: "covers", kind: "COVERS", from: "test", to: "changed", confidence: 1 },
  ],
};

test("ingestion is idempotent and replaces stale facts", async () => {
  const store = new InMemoryGraphStore();
  await store.ingest(graph);
  await store.ingest(graph);
  assert.deepEqual(await store.stats("repo"), { nodeCount: 3, edgeCount: 2 });

  await store.ingest({ ...graph, nodes: graph.nodes.slice(0, 1), edges: [] });
  assert.deepEqual(await store.stats("repo"), { nodeCount: 1, edgeCount: 0 });
});

test("returns bounded source-backed context and test obligations", async () => {
  const store = new InMemoryGraphStore();
  await store.ingest(graph);
  const query = { repositoryId: "repo", changedSymbolIds: ["changed"], maxDepth: 2 };

  const context = await store.contextObligations(query);
  const tests = await store.testObligations(query);

  assert.equal(context[0]?.node.id, "caller");
  assert.deepEqual(context[0]?.path.nodes.map(({ id }) => id), ["caller", "changed"]);
  assert.equal(tests[0]?.test.id, "test");
  assert.equal(tests[0]?.command, "npm test -- test/a.test.ts");
});

test("rejects invalid graph endpoints and unbounded query values", async () => {
  const store = new InMemoryGraphStore();
  await assert.rejects(
    store.ingest({
      ...graph,
      edges: [{ id: "bad", kind: "CALLS", from: "missing", to: "changed", confidence: 1 }],
    }),
    /missing endpoint/,
  );
  await store.ingest(graph);
  await assert.rejects(
    store.evidencePaths({ repositoryId: "repo", changedSymbolIds: ["changed"], maxDepth: 99 }),
    /maxDepth/,
  );
});

test("repository() returns the ingested revision and nodes without re-analyzing", async () => {
  const store = new InMemoryGraphStore();
  assert.equal(await store.repository("repo"), undefined);

  await store.ingest(graph);
  const snapshot = await store.repository("repo");
  assert.equal(snapshot?.repositoryId, "repo");
  assert.equal(snapshot?.revision, "abc");
  assert.deepEqual(
    snapshot?.nodes.map((node) => node.id).sort(),
    ["caller", "changed", "test"],
  );

  await store.ingest({ ...graph, revision: "def" });
  assert.equal((await store.repository("repo"))?.revision, "def");
});

test("fails closed when retrieval targets a replaced ingestion", async () => {
  const store = new InMemoryGraphStore();
  await store.ingest(graph);
  const snapshot = await store.repository("repo");
  assert.ok(snapshot);
  await store.ingest({ ...graph, revision: "def" });

  await assert.rejects(
    store.evidencePaths({
      repositoryId: "repo",
      changedSymbolIds: ["changed"],
      expectedIngestionKey: snapshot.ingestionKey,
    }),
    /changed during patch analysis/,
  );
});
