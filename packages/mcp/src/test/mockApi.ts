import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import type {
  AnalyzeIngestedPatchRequest,
  AnalyzePatchRequest,
  HealthResponse,
  IngestRepositoryRequest,
  IngestRepositoryResponse,
  PatchAnalysis,
} from "@patchproof/shared";

/**
 * A minimal in-process HTTP stand-in for the real `@patchproof/api` Fastify
 * service, used to exercise the MCP server's HTTP client and error handling
 * without depending on a live PatchDocket API or HydraDB instance.
 */
export interface MockApiHandlers {
  health?(): HealthResponse | Promise<HealthResponse>;
  ingestRepository?(body: IngestRepositoryRequest): IngestRepositoryResponse | Promise<IngestRepositoryResponse>;
  analyzePatch?(body: AnalyzePatchRequest): PatchAnalysis | Promise<PatchAnalysis>;
  analyzeIngestedPatch?(body: AnalyzeIngestedPatchRequest): PatchAnalysis | Promise<PatchAnalysis>;
  buildContextPack?(
    body: AnalyzePatchRequest & { format?: string },
  ): { status: number; contentType: string; body: string } | Promise<{ status: number; contentType: string; body: string }>;
}

export interface MockApi {
  url: string;
  close(): Promise<void>;
}

const DEFAULT_ANALYSIS: PatchAnalysis = {
  analysisId: "mock-analysis-id",
  repositoryId: "mock-repo",
  revision: "abc123",
  changedSymbols: [
    {
      symbolId: "changed",
      changeKind: "modified",
      location: { path: "src/a.ts", startLine: 1, endLine: 4 },
    },
  ],
  context: [
    {
      node: { id: "entry", kind: "entrypoint", label: "main" },
      reason: "calls the changed symbol",
      score: 0.9,
      path: { nodes: [], edges: [], score: 0.9, reason: "CALLS" },
    },
  ],
  tests: [
    {
      test: { id: "test", kind: "test", label: "a test" },
      command: "npm test",
      reason: "covers the changed symbol",
      path: { nodes: [], edges: [], score: 0.9, reason: "COVERS" },
    },
  ],
  unsupportedChanges: [],
  metrics: {
    analyzedAt: new Date(0).toISOString(),
    durationMs: 1.5,
    graphNodeCount: 3,
    graphEdgeCount: 2,
  },
};

export async function startMockApi(handlers: MockApiHandlers = {}): Promise<MockApi> {
  const server: Server = createServer((request, response) => {
    void route(request, response, handlers);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function route(request: IncomingMessage, response: ServerResponse, handlers: MockApiHandlers): Promise<void> {
  const path = request.url ?? "/";
  try {
    if (request.method === "GET" && path === "/health") {
      const body = await (handlers.health ? handlers.health() : Promise.resolve(defaultHealth()));
      send(response, 200, body);
      return;
    }
    if (request.method === "POST" && path === "/v1/repositories/ingest") {
      const body = await readJson<IngestRepositoryRequest>(request);
      const result = await (handlers.ingestRepository
        ? handlers.ingestRepository(body)
        : Promise.resolve(defaultIngest(body)));
      send(response, 201, result);
      return;
    }
    if (request.method === "POST" && path === "/v1/patches/analyze") {
      const body = await readJson<AnalyzePatchRequest>(request);
      const result = await (handlers.analyzePatch ? handlers.analyzePatch(body) : Promise.resolve(DEFAULT_ANALYSIS));
      send(response, 200, result);
      return;
    }
    if (request.method === "POST" && path === "/v1/patches/analyze-ingested") {
      const body = await readJson<AnalyzeIngestedPatchRequest>(request);
      const result = await (handlers.analyzeIngestedPatch
        ? handlers.analyzeIngestedPatch(body)
        : Promise.resolve(DEFAULT_ANALYSIS));
      send(response, 200, result);
      return;
    }
    if (request.method === "POST" && path === "/v1/context-pack") {
      const body = await readJson<AnalyzePatchRequest & { format?: string }>(request);
      const result = await (handlers.buildContextPack
        ? handlers.buildContextPack(body)
        : Promise.resolve(defaultContextPack()));
      response.writeHead(result.status, { "content-type": result.contentType });
      response.end(result.body);
      return;
    }
    send(response, 404, { error: { code: "NOT_FOUND", message: `No mock route for ${request.method} ${path}` } });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    send(response, 500, { error: { code: "MOCK_API_ERROR", message } });
  }
}

function defaultHealth(): HealthResponse {
  return { status: "ok", hydraDb: "connected", version: "0.1.0-mock" };
}

function defaultIngest(body: IngestRepositoryRequest): IngestRepositoryResponse {
  return {
    repositoryId: "mock-repo",
    revision: body.revision ?? "mock-revision",
    nodeCount: 12,
    edgeCount: 20,
    durationMs: 4.2,
  };
}

function defaultContextPack(): { status: number; contentType: string; body: string } {
  return {
    status: 200,
    contentType: "application/json; charset=utf-8",
    body: JSON.stringify({ packHash: "mock-hash", analysis: DEFAULT_ANALYSIS }),
  };
}

function send(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(text);
}

async function readJson<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text.length === 0 ? ({} as T) : (JSON.parse(text) as T);
}
