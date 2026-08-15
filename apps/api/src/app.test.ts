import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryGraphStore } from "@patchproof/hydradb";
import type { RepositoryGraph } from "@patchproof/shared";

import { buildApp } from "./app.js";
import type { RepositoryAnalyzer } from "./types.js";

const graph: RepositoryGraph = {
  repositoryId: "demo",
  revision: "abc",
  nodes: [
    {
      id: "changed",
      kind: "symbol",
      label: "changed",
      location: { path: "src/a.ts", startLine: 1, endLine: 4 },
    },
    {
      id: "entry",
      kind: "entrypoint",
      label: "main",
      location: { path: "src/main.ts", startLine: 1, endLine: 10 },
    },
    {
      id: "test",
      kind: "test",
      label: "a test",
      location: { path: "test/a.test.ts", startLine: 1, endLine: 10 },
    },
  ],
  edges: [
    { id: "call", kind: "CALLS", from: "entry", to: "changed", confidence: 1 },
    { id: "cover", kind: "COVERS", from: "test", to: "changed", confidence: 1 },
  ],
};

const analyzer: RepositoryAnalyzer = {
  async analyzeRepository() {
    return graph;
  },
  mapUnifiedDiffToSymbols() {
    return {
      changedSymbols: [
        {
          symbolId: "changed",
          changeKind: "modified",
          location: { path: "src/a.ts", startLine: 1, endLine: 4 },
        },
      ],
      unsupportedChanges: [],
    };
  },
};

test("health reports the injected graph adapter", async (context) => {
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  const response = await app.inject({ method: "GET", url: "/health" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    status: "ok",
    hydraDb: "connected",
    version: "0.1.0",
  });
});

test("ingests repositories through the analyzer", async (context) => {
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/v1/repositories/ingest",
    payload: { repositoryPath: "/repo", revision: "abc" },
  });
  assert.equal(response.statusCode, 201);
  assert.deepEqual(
    (({ repositoryId, revision, nodeCount, edgeCount }) => ({
      repositoryId,
      revision,
      nodeCount,
      edgeCount,
    }))(response.json()),
    { repositoryId: "demo", revision: "abc", nodeCount: 3, edgeCount: 2 },
  );
});

test("analyzes a patch into evidence-backed context and tests", async (context) => {
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze",
    payload: {
      repositoryPath: "/repo",
      revision: "abc",
      unifiedDiff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new",
      maxDepth: 3,
    },
  });

  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(body.context[0].node.id, "entry");
  assert.equal(body.tests[0].test.id, "test");
  assert.deepEqual(body.context[0].path.nodes.map(({ id }: { id: string }) => id), [
    "entry",
    "changed",
  ]);
});

test("supports the web client's unversioned patch analysis route", async (context) => {
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/patches/analyze",
    payload: {
      repositoryPath: "/repo",
      revision: "abc",
      unifiedDiff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new",
    },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().changedSymbols[0].symbolId, "changed");
});

test("returns explicit validation errors", async (context) => {
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze",
    payload: { repositoryPath: "/repo", revision: "abc", unifiedDiff: "x", maxDepth: 99 },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "INVALID_REQUEST");
});

test("demo reset clears ingested data", async (context) => {
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  await app.inject({ method: "POST", url: "/v1/demo/ingest", payload: graph });
  assert.equal(
    (await app.inject({ method: "GET", url: "/v1/demo/repositories/demo" })).json().nodeCount,
    3,
  );
  assert.equal((await app.inject({ method: "POST", url: "/v1/demo/reset" })).statusCode, 204);
  assert.equal(
    (await app.inject({ method: "GET", url: "/v1/demo/repositories/demo" })).json().nodeCount,
    0,
  );
});
