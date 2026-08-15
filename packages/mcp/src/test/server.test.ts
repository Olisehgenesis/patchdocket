import assert from "node:assert/strict";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createPatchDocketMcpServer } from "../server.js";
import { createLogger } from "../logger.js";
import { startMockApi, type MockApi } from "./mockApi.js";

async function connectedClient(apiUrl: string): Promise<{ client: Client; close(): Promise<void> }> {
  const server = createPatchDocketMcpServer({
    apiClient: { baseUrl: apiUrl },
    logger: createLogger("silent"),
  });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

test("tool discovery: exposes exactly the four curated PatchDocket tools", async () => {
  const api = await startMockApi();
  const { client, close } = await connectedClient(api.url);
  try {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, ["analyze_patch", "build_context_pack", "health", "ingest_repository"]);

    const analyzePatch = tools.find((tool) => tool.name === "analyze_patch");
    assert.ok(analyzePatch, "analyze_patch tool should be registered");
    const required = (analyzePatch?.inputSchema as { required?: string[] }).required ?? [];
    assert.deepEqual(required.sort(), ["revision", "unifiedDiff"]);
    const analyzeProperties = Object.keys(
      (analyzePatch?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {},
    );
    assert.ok(analyzeProperties.includes("repositoryId"));

    const buildContextPack = tools.find((tool) => tool.name === "build_context_pack");
    const properties = Object.keys(
      (buildContextPack?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {},
    ).sort();
    assert.deepEqual(properties, [
      "contextTokenBudget",
      "format",
      "maxCharacters",
      "maxDepth",
      "maxTokens",
      "repositoryPath",
      "revision",
      "unifiedDiff",
    ]);
  } finally {
    await close();
    await api.close();
  }
});

test("analyze_patch: live-shaped call returns graph-backed context and test obligations", async () => {
  const api = await startMockApi();
  const { client, close } = await connectedClient(api.url);
  try {
    const result = await client.callTool({
      name: "analyze_patch",
      arguments: {
        repositoryPath: "/repo",
        revision: "abc123",
        unifiedDiff: "diff --git a/src/a.ts b/src/a.ts\n+changed\n",
        maxDepth: 4,
        contextTokenBudget: 6000,
      },
    });

    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    assert.equal(content[0]?.type, "text");
    const parsed = JSON.parse(content[0]?.text ?? "{}") as {
      analysisId: string;
      context: unknown[];
      tests: unknown[];
      unsupportedChanges: unknown[];
      metrics: { graphNodeCount: number };
    };
    assert.equal(parsed.analysisId, "mock-analysis-id");
    assert.equal(parsed.context.length, 1);
    assert.equal(parsed.tests.length, 1);
    assert.deepEqual(parsed.unsupportedChanges, []);
    assert.equal(parsed.metrics.graphNodeCount, 3);
  } finally {
    await close();
    await api.close();
  }
});

test("analyze_patch: uses the already-ingested route when repositoryId is provided", async () => {
  let observedRepositoryId = "";
  const api = await startMockApi({
    analyzeIngestedPatch(body) {
      observedRepositoryId = body.repositoryId;
      return {
        analysisId: "ingested-analysis",
        repositoryId: body.repositoryId,
        revision: body.revision,
        changedSymbols: [],
        context: [],
        tests: [],
        unsupportedChanges: [],
        metrics: {
          analyzedAt: new Date(0).toISOString(),
          durationMs: 0,
          graphNodeCount: 0,
          graphEdgeCount: 0,
        },
      };
    },
  });
  const { client, close } = await connectedClient(api.url);
  try {
    const result = await client.callTool({
      name: "analyze_patch",
      arguments: {
        repositoryId: "mock-repo",
        revision: "abc123",
        unifiedDiff: "diff --git a/src/a.ts b/src/a.ts\n+changed\n",
      },
    });
    assert.equal(result.isError, undefined);
    assert.equal(observedRepositoryId, "mock-repo");
  } finally {
    await close();
    await api.close();
  }
});

test("analyze_patch: propagates network failures explicitly, without swallowing them", async () => {
  // Port 0 is never a live listener; connecting to it forces a network-level failure so we can
  // assert the MCP layer surfaces it as an explicit isError result instead of hanging or throwing
  // an unhandled protocol error.
  const { client, close } = await connectedClient("http://127.0.0.1:1");
  try {
    const result = await client.callTool({
      name: "analyze_patch",
      arguments: {
        repositoryPath: "/repo",
        revision: "abc123",
        unifiedDiff: "diff --git a/src/a.ts b/src/a.ts\n+changed\n",
      },
    });
    assert.equal(result.isError, true);
    const content = result.content as Array<{ type: string; text: string }>;
    const parsed = JSON.parse(content[0]?.text ?? "{}") as { error: { kind: string; message: string } };
    assert.equal(parsed.error.kind, "network");
    assert.match(parsed.error.message, /Could not reach the PatchDocket API/);
  } finally {
    await close();
  }
});

test("analyze_patch: propagates HTTP-level API errors (status, code, message, details)", async () => {
  const api = await startMockApiWithHttpError();
  const { client, close } = await connectedClient(api.url);
  try {
    const result = await client.callTool({
      name: "analyze_patch",
      arguments: {
        repositoryPath: "/repo",
        revision: "abc123",
        unifiedDiff: "diff --git a/src/a.ts b/src/a.ts\n+changed\n",
      },
    });
    assert.equal(result.isError, true);
    const content = result.content as Array<{ type: string; text: string }>;
    const parsed = JSON.parse(content[0]?.text ?? "{}") as {
      error: { kind: string; statusCode: number; code: string; message: string; details: unknown };
    };
    assert.equal(parsed.error.kind, "http");
    assert.equal(parsed.error.statusCode, 400);
    assert.equal(parsed.error.code, "INVALID_MAX_DEPTH");
    assert.equal(parsed.error.message, "maxDepth must be between 1 and 8");
  } finally {
    await close();
    await api.close();
  }
});

async function startMockApiWithHttpError(): Promise<MockApi> {
  const { createServer } = await import("node:http");
  const server = createServer((_request, response) => {
    response.writeHead(400, { "content-type": "application/json; charset=utf-8" });
    response.end(
      JSON.stringify({
        error: { code: "INVALID_MAX_DEPTH", message: "maxDepth must be between 1 and 8", details: { maxDepth: 99 } },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

test("build_context_pack: returns bounded pack text for the requested format", async () => {
  const api = await startMockApi();
  const { client, close } = await connectedClient(api.url);
  try {
    const result = await client.callTool({
      name: "build_context_pack",
      arguments: {
        repositoryPath: "/repo",
        revision: "abc123",
        unifiedDiff: "diff --git a/src/a.ts b/src/a.ts\n+changed\n",
        format: "json",
      },
    });
    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    const parsed = JSON.parse(content[0]?.text ?? "{}") as { packHash: string };
    assert.equal(parsed.packHash, "mock-hash");
  } finally {
    await close();
    await api.close();
  }
});

test("health: reports API status", async () => {
  const api = await startMockApi();
  const { client, close } = await connectedClient(api.url);
  try {
    const result = await client.callTool({ name: "health", arguments: {} });
    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    const parsed = JSON.parse(content[0]?.text ?? "{}") as { status: string; hydraDb: string };
    assert.equal(parsed.status, "ok");
    assert.equal(parsed.hydraDb, "connected");
  } finally {
    await close();
    await api.close();
  }
});
