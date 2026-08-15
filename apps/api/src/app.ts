import { createHash } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import {
  buildContextPack,
  renderContextPackJson,
  renderContextPackMarkdown,
} from "@patchproof/context-pack";
import type {
  AnalyzeIngestedPatchRequest,
  AnalyzePatchRequest,
  GraphNode,
  HealthResponse,
  IngestRepositoryRequest,
  IngestRepositoryResponse,
  PatchAnalysis,
  RepositoryGraph,
} from "@patchproof/shared";
import type { GraphStore } from "@patchproof/hydradb";

import { RequestError, type ApiErrorBody, type RepositoryAnalyzer } from "./types.js";

export interface ApiDependencies {
  graph: GraphStore;
  analyzer: RepositoryAnalyzer;
  version?: string;
  logger?: boolean;
}

interface ContextPackRequest extends AnalyzePatchRequest {
  analysisId?: string;
  format?: "json" | "markdown";
  maxCharacters?: number;
  maxTokens?: number;
}

export function buildApp(dependencies: ApiDependencies): FastifyInstance {
  const app = Fastify({ logger: dependencies.logger ?? false });
  const version = dependencies.version ?? "0.1.0";
  const analyses = new Map<string, {
    analysis: PatchAnalysis;
    repositoryPath?: string;
    sourceFingerprint?: string;
  }>();

  const rememberAnalysis = async (
    analysis: PatchAnalysis,
    repositoryPath?: string,
  ): Promise<PatchAnalysis> => {
    const sourceFingerprint = repositoryPath === undefined
      ? undefined
      : (await buildContextPack(analysis, {
          repositoryPath,
          maxCharacters: 256,
          maxTokens: 64,
        })).provenance.sourceFingerprint;
    analyses.delete(analysis.analysisId);
    analyses.set(analysis.analysisId, {
      analysis,
      ...(repositoryPath === undefined ? {} : { repositoryPath }),
      ...(sourceFingerprint === undefined ? {} : { sourceFingerprint }),
    });
    if (analyses.size > 100) {
      const oldest = analyses.keys().next().value as string | undefined;
      if (oldest !== undefined) analyses.delete(oldest);
    }
    return analysis;
  };

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof RequestError) {
      const body: ApiErrorBody = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      };
      void reply.status(error.statusCode).send(body);
      return;
    }
    if (hasValidation(error)) {
      void reply.status(400).send({
        error: {
          code: "INVALID_REQUEST",
          message: "Request validation failed",
          details: error.validation,
        },
      } satisfies ApiErrorBody);
      return;
    }

    app.log.error(error);
    void reply.status(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: "The request could not be completed",
      },
    } satisfies ApiErrorBody);
  });

  app.get("/health", async (_request, reply) => {
    const health = await dependencies.graph.health();
    const body: HealthResponse = {
      status: health.connected ? "ok" : "degraded",
      hydraDb: health.connected ? "connected" : "unavailable",
      version,
    };
    return reply.status(health.connected ? 200 : 503).send(body);
  });

  app.post<{ Body: IngestRepositoryRequest }>(
    "/v1/repositories/ingest",
    { schema: { body: ingestRequestSchema } },
    async (request, reply) => {
      const startedAt = performance.now();
      const graph = await dependencies.analyzer.analyzeRepository({
        repositoryPath: request.body.repositoryPath,
        ...(request.body.revision === undefined ? {} : { revision: request.body.revision }),
      });
      const counts = await dependencies.graph.ingest(graph);
      const response: IngestRepositoryResponse = {
        repositoryId: graph.repositoryId,
        revision: graph.revision,
        nodeCount: counts.nodeCount,
        edgeCount: counts.edgeCount,
        durationMs: elapsed(startedAt),
      };
      return reply.status(201).send(response);
    },
  );

  const assembleAnalysis = async (input: {
    repositoryId: string;
    revision: string;
    nodes: readonly GraphNode[];
    unifiedDiff: string;
    maxDepth?: number;
    contextTokenBudget?: number;
    expectedIngestionKey?: string;
    startedAt: number;
  }): Promise<PatchAnalysis> => {
    const mapping = dependencies.analyzer.mapUnifiedDiffToSymbols(input.unifiedDiff, input.nodes);
    const changedSymbolIds = mapping.changedSymbols.map(({ symbolId }) => symbolId);
    const limit = contextLimit(input.contextTokenBudget);
    const query = {
      repositoryId: input.repositoryId,
      changedSymbolIds,
      ...(input.maxDepth === undefined ? {} : { maxDepth: input.maxDepth }),
      ...(input.expectedIngestionKey === undefined
        ? {}
        : { expectedIngestionKey: input.expectedIngestionKey }),
      limit,
    };
    const context = await dependencies.graph.contextObligations(query);
    const tests = await dependencies.graph.testObligations(query);
    const stats = await dependencies.graph.stats(input.repositoryId);
    if (input.expectedIngestionKey !== undefined) {
      const current = await dependencies.graph.repository(input.repositoryId);
      if (current?.ingestionKey !== input.expectedIngestionKey) {
        throw new RequestError(
          409,
          "REPOSITORY_CHANGED",
          `Repository ${input.repositoryId} changed during patch analysis`,
        );
      }
    }
    const analysis: PatchAnalysis = {
      analysisId: analysisId(input.repositoryId, input.revision, input.unifiedDiff, {
        ...(input.maxDepth === undefined ? {} : { maxDepth: input.maxDepth }),
        ...(input.contextTokenBudget === undefined
          ? {}
          : { contextTokenBudget: input.contextTokenBudget }),
        ...(input.expectedIngestionKey === undefined
          ? {}
          : { ingestionKey: input.expectedIngestionKey }),
      }),
      repositoryId: input.repositoryId,
      revision: input.revision,
      changedSymbols: mapping.changedSymbols,
      context,
      tests,
      unsupportedChanges: mapping.unsupportedChanges,
      metrics: {
        analyzedAt: new Date().toISOString(),
        durationMs: elapsed(input.startedAt),
        graphNodeCount: stats.nodeCount,
        graphEdgeCount: stats.edgeCount,
      },
    };
    return analysis;
  };

  const analyzePatch = async (body: AnalyzePatchRequest): Promise<PatchAnalysis> => {
    validateAnalysisBounds(body);
    const startedAt = performance.now();
    const graph = await dependencies.analyzer.analyzeRepository({
      repositoryPath: body.repositoryPath,
      revision: body.revision,
    });
    await dependencies.graph.ingest(graph);
    const snapshot = await dependencies.graph.repository(graph.repositoryId);
    if (snapshot === undefined || snapshot.revision !== graph.revision) {
      throw new RequestError(
        409,
        "INGESTION_INCOMPLETE",
        `Repository ${graph.repositoryId} was not ready after ingestion`,
      );
    }
    return rememberAnalysis(await assembleAnalysis({
      repositoryId: graph.repositoryId,
      revision: graph.revision,
      nodes: graph.nodes,
      unifiedDiff: body.unifiedDiff,
      ...(body.maxDepth === undefined ? {} : { maxDepth: body.maxDepth }),
      ...(body.contextTokenBudget === undefined
        ? {}
        : { contextTokenBudget: body.contextTokenBudget }),
      expectedIngestionKey: snapshot.ingestionKey,
      startedAt,
    }), body.repositoryPath);
  };

  /**
   * Analyzes a patch against a repository graph that has already been
   * ingested, without invoking the analyzer or re-ingesting: the repository
   * is never re-read from disk. Validates that the ingested revision
   * matches the requested revision before analyzing.
   */
  const analyzeIngestedPatch = async (
    body: AnalyzeIngestedPatchRequest,
  ): Promise<PatchAnalysis> => {
    validateAnalysisBounds(body);
    const startedAt = performance.now();
    const snapshot = await dependencies.graph.repository(body.repositoryId);
    if (snapshot === undefined) {
      throw new RequestError(
        404,
        "REPOSITORY_NOT_INGESTED",
        `Repository ${body.repositoryId} has not been ingested`,
      );
    }
    if (snapshot.revision !== body.revision) {
      throw new RequestError(
        409,
        "REVISION_MISMATCH",
        `Repository ${body.repositoryId} is ingested at revision ${snapshot.revision}, not ${body.revision}`,
        { ingestedRevision: snapshot.revision, requestedRevision: body.revision },
      );
    }
    const analysis = await assembleAnalysis({
      repositoryId: body.repositoryId,
      revision: snapshot.revision,
      nodes: snapshot.nodes,
      unifiedDiff: body.unifiedDiff,
      ...(body.maxDepth === undefined ? {} : { maxDepth: body.maxDepth }),
      ...(body.contextTokenBudget === undefined
        ? {}
        : { contextTokenBudget: body.contextTokenBudget }),
      startedAt,
      expectedIngestionKey: snapshot.ingestionKey,
    });
    return rememberAnalysis(analysis);
  };

  const analyzeRouteOptions = {
    schema: { body: analyzeRequestSchema },
  } as const;
  app.post<{ Body: AnalyzePatchRequest }>(
    "/v1/patches/analyze",
    analyzeRouteOptions,
    (request) => analyzePatch(request.body),
  );
  app.post<{ Body: AnalyzePatchRequest }>(
    "/patches/analyze",
    analyzeRouteOptions,
    (request) => analyzePatch(request.body),
  );

  app.post<{ Body: AnalyzeIngestedPatchRequest }>(
    "/v1/patches/analyze-ingested",
    { schema: { body: analyzeIngestedRequestSchema } },
    (request) => analyzeIngestedPatch(request.body),
  );

  app.post<{ Body: ContextPackRequest }>(
    "/v1/context-pack",
    { schema: { body: contextPackRequestSchema } },
    async (request, reply) => {
      const cached = request.body.analysisId === undefined
        ? undefined
        : analyses.get(request.body.analysisId);
      if (request.body.analysisId !== undefined && cached === undefined) {
        throw new RequestError(
          404,
          "ANALYSIS_NOT_FOUND",
          `Analysis ${request.body.analysisId} is no longer available; run patch analysis again`,
        );
      }
      if (
        cached !== undefined
        && (cached.repositoryPath !== request.body.repositoryPath
          || cached.analysis.revision !== request.body.revision)
      ) {
        throw new RequestError(
          409,
          "ANALYSIS_MISMATCH",
          "The cached analysis does not match this repository path and revision",
        );
      }
      const analysis = cached?.analysis ?? await analyzePatch(request.body);
      const pack = await buildContextPack(analysis, {
        repositoryPath: request.body.repositoryPath,
        ...(request.body.maxCharacters === undefined
          ? {}
          : { maxCharacters: request.body.maxCharacters }),
        ...(request.body.maxTokens === undefined ? {} : { maxTokens: request.body.maxTokens }),
      });
      const expectedFingerprint = cached?.sourceFingerprint
        ?? analyses.get(analysis.analysisId)?.sourceFingerprint;
      if (
        expectedFingerprint !== undefined
        && pack.provenance.sourceFingerprint !== expectedFingerprint
      ) {
        throw new RequestError(
        409,
        "SOURCE_CHANGED",
        "Repository source changed after analysis; run patch analysis again before exporting",
        );
      }
      reply.header("ETag", `"sha256-${pack.packHash}"`);
      if (request.body.format === "markdown") {
        return reply
          .type("text/markdown; charset=utf-8")
          .send(renderContextPackMarkdown(pack));
      }
      return reply
        .type("application/json; charset=utf-8")
        .send(renderContextPackJson(pack));
    },
  );

  app.post<{ Body: RepositoryGraph }>(
    "/v1/demo/ingest",
    { schema: { body: graphSchema } },
    async (request, reply) => {
      const counts = await dependencies.graph.ingest(request.body);
      return reply.status(201).send({
        repositoryId: request.body.repositoryId,
        revision: request.body.revision,
        ...counts,
      });
    },
  );

  app.post("/v1/demo/reset", async (_request, reply) => {
    await dependencies.graph.reset();
    return reply.status(204).send();
  });

  app.get<{ Params: { repositoryId: string } }>(
    "/v1/demo/repositories/:repositoryId",
    { schema: { params: repositoryParamsSchema } },
    async (request) => ({
      repositoryId: request.params.repositoryId,
      ...(await dependencies.graph.stats(request.params.repositoryId)),
    }),
  );

  app.addHook("onClose", async () => {
    await dependencies.graph.close();
  });

  return app;
}

const ingestRequestSchema = {
  type: "object",
  additionalProperties: false,
  required: ["repositoryPath"],
  properties: {
    repositoryPath: { type: "string", minLength: 1 },
    revision: { type: "string", minLength: 1 },
  },
} as const;

const analyzeRequestSchema = {
  type: "object",
  additionalProperties: false,
  required: ["repositoryPath", "revision", "unifiedDiff"],
  properties: {
    repositoryPath: { type: "string", minLength: 1 },
    revision: { type: "string", minLength: 1 },
    unifiedDiff: { type: "string", minLength: 1 },
    maxDepth: { type: "integer", minimum: 1, maximum: 8 },
    contextTokenBudget: { type: "integer", minimum: 128, maximum: 100000 },
  },
} as const;

const analyzeIngestedRequestSchema = {
  type: "object",
  additionalProperties: false,
  required: ["repositoryId", "revision", "unifiedDiff"],
  properties: {
    repositoryId: { type: "string", minLength: 1 },
    revision: { type: "string", minLength: 1 },
    unifiedDiff: { type: "string", minLength: 1 },
    maxDepth: { type: "integer", minimum: 1, maximum: 8 },
    contextTokenBudget: { type: "integer", minimum: 128, maximum: 100000 },
  },
} as const;

const contextPackRequestSchema = {
  ...analyzeRequestSchema,
  properties: {
    ...analyzeRequestSchema.properties,
    analysisId: { type: "string", minLength: 1, maxLength: 128 },
    format: { type: "string", enum: ["json", "markdown"] },
    maxCharacters: { type: "integer", minimum: 256, maximum: 100000 },
    maxTokens: { type: "integer", minimum: 64, maximum: 25000 },
  },
} as const;

const graphSchema = {
  type: "object",
  additionalProperties: false,
  required: ["repositoryId", "revision", "nodes", "edges"],
  properties: {
    repositoryId: { type: "string", minLength: 1 },
    revision: { type: "string", minLength: 1 },
    nodes: { type: "array", maxItems: 100000, items: { type: "object" } },
    edges: { type: "array", maxItems: 200000, items: { type: "object" } },
  },
} as const;

const repositoryParamsSchema = {
  type: "object",
  required: ["repositoryId"],
  properties: { repositoryId: { type: "string", minLength: 1 } },
} as const;

function validateAnalysisBounds(request: {
  maxDepth?: number;
  contextTokenBudget?: number;
}): void {
  if (
    request.maxDepth !== undefined &&
    (!Number.isInteger(request.maxDepth) || request.maxDepth < 1 || request.maxDepth > 8)
  ) {
    throw new RequestError(400, "INVALID_MAX_DEPTH", "maxDepth must be between 1 and 8");
  }
  if (
    request.contextTokenBudget !== undefined &&
    (!Number.isInteger(request.contextTokenBudget) ||
      request.contextTokenBudget < 128 ||
      request.contextTokenBudget > 100_000)
  ) {
    throw new RequestError(
      400,
      "INVALID_CONTEXT_BUDGET",
      "contextTokenBudget must be between 128 and 100000",
    );
  }
}

function contextLimit(tokenBudget = 6_000): number {
  return Math.max(1, Math.min(200, Math.floor(tokenBudget / 120)));
}

function elapsed(startedAt: number): number {
  return Number((performance.now() - startedAt).toFixed(3));
}

function analysisId(
  repositoryId: string,
  revision: string,
  diff: string,
  options: {
    maxDepth?: number;
    contextTokenBudget?: number;
    ingestionKey?: string;
  },
): string {
  return createHash("sha256")
    .update(repositoryId)
    .update("\0")
    .update(revision)
    .update("\0")
    .update(diff)
    .update("\0")
    .update(JSON.stringify({
      maxDepth: options.maxDepth ?? 4,
      contextTokenBudget: options.contextTokenBudget ?? 6_000,
      ingestionKey: options.ingestionKey ?? "",
    }))
    .digest("hex")
    .slice(0, 24);
}

function hasValidation(value: unknown): value is { validation: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    "validation" in value &&
    value.validation !== undefined
  );
}
