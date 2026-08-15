import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

const throwingAnalyzer: RepositoryAnalyzer = {
  async analyzeRepository() {
    throw new Error(
      "analyzeRepository must not be called when analyzing an already-ingested repository",
    );
  },
  mapUnifiedDiffToSymbols(unifiedDiff, nodes) {
    return {
      ...analyzer.mapUnifiedDiffToSymbols(unifiedDiff, nodes),
      unsupportedChanges: [{ path: "src/other.ts", startLine: 5, endLine: 5 }],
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
  const repositoryPath = await mkdtemp(join(tmpdir(), "patchdocket-api-analysis-"));
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze",
    payload: {
      repositoryPath,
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
  const repositoryPath = await mkdtemp(join(tmpdir(), "patchdocket-api-unversioned-"));
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/patches/analyze",
    payload: {
      repositoryPath,
      revision: "abc",
      unifiedDiff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new",
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().changedSymbols[0].symbolId, "changed");
});

test("builds a deterministic IDE context pack from live analysis", async (context) => {
  const repositoryPath = await mkdtemp(join(tmpdir(), "patchproof-api-pack-"));
  await mkdir(join(repositoryPath, "src"), { recursive: true });
  await writeFile(join(repositoryPath, "src/a.ts"), "export function changed() {\n  return 1;\n}\n");
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());

  const response = await app.inject({
    method: "POST",
    url: "/v1/context-pack",
    payload: {
      repositoryPath,
      revision: "abc",
      unifiedDiff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -2 +2 @@\n-  return 1;\n+  return 2;",
      format: "json",
      maxCharacters: 2000,
      maxTokens: 500,
    },
  });

  assert.equal(response.statusCode, 200);
  assert.match(String(response.headers.etag), /^"sha256-[a-f0-9]{64}"$/);
  const body = response.json();
  assert.equal(body.provenance.analysisId.length, 24);
  assert.equal(body.changedSymbols[0].sourceStatus, "included");
  assert.equal(body.snippets[0].path, "src/a.ts");
});

test("builds a context pack from the exact cached analysis shown by the client", async (context) => {
  const repositoryPath = await mkdtemp(join(tmpdir(), "patchdocket-api-cached-pack-"));
  await mkdir(join(repositoryPath, "src"), { recursive: true });
  await writeFile(join(repositoryPath, "src/a.ts"), "export function changed() {\n  return 1;\n}\n");
  let analysisCalls = 0;
  const countingAnalyzer = {
    ...analyzer,
    async analyzeRepository() {
      analysisCalls += 1;
      return graph;
    },
  };
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer: countingAnalyzer });
  context.after(() => app.close());
  const request = {
    repositoryPath,
    revision: "abc",
    unifiedDiff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -2 +2 @@\n-  return 1;\n+  return 2;",
  };
  const analyzed = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze",
    payload: request,
  });
  const analysisId = analyzed.json().analysisId as string;
  const packed = await app.inject({
    method: "POST",
    url: "/v1/context-pack",
    payload: { ...request, analysisId, format: "json" },
  });

  assert.equal(packed.statusCode, 200);
  assert.equal(packed.json().provenance.analysisId, analysisId);
  assert.equal(analysisCalls, 1);
});

test("rejects cached context-pack export when referenced source changed", async (context) => {
  const repositoryPath = await mkdtemp(join(tmpdir(), "patchdocket-api-stale-pack-"));
  await mkdir(join(repositoryPath, "src"), { recursive: true });
  const sourcePath = join(repositoryPath, "src/a.ts");
  await writeFile(sourcePath, "export function changed() {\n  return 1;\n}\n");
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer });
  context.after(() => app.close());
  const request = {
    repositoryPath,
    revision: "abc",
    unifiedDiff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -2 +2 @@\n-  return 1;\n+  return 2;",
  };
  const analyzed = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze",
    payload: request,
  });
  await writeFile(sourcePath, "export function changed() {\n  return 99;\n}\n");
  const packed = await app.inject({
    method: "POST",
    url: "/v1/context-pack",
    payload: { ...request, analysisId: analyzed.json().analysisId, format: "json" },
  });

  assert.equal(packed.statusCode, 409);
  assert.equal(packed.json().error.code, "SOURCE_CHANGED");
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

test("analyzes an already-ingested repository without invoking the analyzer or re-ingesting", async (context) => {
  const store = new InMemoryGraphStore();
  await store.ingest(graph);
  const statsBefore = await store.stats("demo");
  // Uses `throwingAnalyzer`, whose `analyzeRepository` throws: a 200 response
  // here proves it was never called (the request would otherwise fail with
  // a 500 from the uncaught rejection).
  const app = buildApp({ graph: store, analyzer: throwingAnalyzer });
  context.after(() => app.close());

  const response = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze-ingested",
    payload: {
      repositoryId: "demo",
      revision: "abc",
      unifiedDiff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new",
    },
  });

  assert.equal(response.statusCode, 200);
  const body = response.json();
  assert.equal(body.repositoryId, "demo");
  assert.equal(body.revision, "abc");
  assert.equal(body.context[0].node.id, "entry");
  assert.equal(body.tests[0].test.id, "test");
  // Unsupported-change reporting from the analyzer's diff mapping is
  // preserved through the pre-ingested route exactly like the live route.
  assert.deepEqual(body.unsupportedChanges, [
    { path: "src/other.ts", startLine: 5, endLine: 5 },
  ]);
  // Never re-ingested: node/edge counts are unchanged.
  assert.deepEqual(await store.stats("demo"), statsBefore);
});

test("analyze-ingested returns 404 when the repository has not been ingested", async (context) => {
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer: throwingAnalyzer });
  context.after(() => app.close());

  const response = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze-ingested",
    payload: { repositoryId: "missing", revision: "abc", unifiedDiff: "x" },
  });

  assert.equal(response.statusCode, 404);
  assert.equal(response.json().error.code, "REPOSITORY_NOT_INGESTED");
});

test("analyze-ingested returns 409 when the requested revision does not match the ingested revision", async (context) => {
  const store = new InMemoryGraphStore();
  await store.ingest(graph);
  const app = buildApp({ graph: store, analyzer: throwingAnalyzer });
  context.after(() => app.close());

  const response = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze-ingested",
    payload: { repositoryId: "demo", revision: "different", unifiedDiff: "x" },
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error.code, "REVISION_MISMATCH");
});

test("analyze-ingested rejects requests missing required fields", async (context) => {
  const app = buildApp({ graph: new InMemoryGraphStore(), analyzer: throwingAnalyzer });
  context.after(() => app.close());

  const response = await app.inject({
    method: "POST",
    url: "/v1/patches/analyze-ingested",
    payload: { repositoryId: "demo", unifiedDiff: "x" },
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "INVALID_REQUEST");
});
