import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { PatchDocketApiClient, type ApiClientOptions } from "./client.js";
import { createLogger, type Logger } from "./logger.js";
import { loadLimits, type McpLimits } from "./limits.js";
import { registerHealthTool } from "./tools/health.js";
import { registerIngestRepositoryTool } from "./tools/ingestRepository.js";
import { registerAnalyzePatchTool } from "./tools/analyzePatch.js";
import { registerBuildContextPackTool } from "./tools/buildContextPack.js";

export const SERVER_NAME = "patchdocket-mcp";
export const SERVER_VERSION = "0.1.0";

export interface CreateServerOptions {
  /** Overrides for the PatchDocket API client, primarily for tests. */
  apiClient?: ApiClientOptions;
  /** Overrides response-size/request-size bounds, primarily for tests. */
  limits?: McpLimits;
  /** Overrides the logger, primarily for tests. */
  logger?: Logger;
}

/**
 * Builds the PatchDocket MCP server: an `McpServer` with four curated tools
 * registered (`health`, `ingest_repository`, `analyze_patch`,
 * `build_context_pack`), each a thin, validated wrapper over the PatchDocket
 * HTTP API. Callers connect this to whatever `Transport` is appropriate
 * (stdio in production, an in-memory transport in tests).
 */
export function createPatchDocketMcpServer(options: CreateServerOptions = {}): McpServer {
  const logger = options.logger ?? createLogger();
  const limits = options.limits ?? loadLimits();
  const apiClient = new PatchDocketApiClient(options.apiClient);

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        "PatchDocket wraps a local PatchDocket API to provide graph-proven context and test obligations for a patch. Call `health` first to confirm the API is reachable, then `analyze_patch` or `build_context_pack` with a repository path, revision, and unified diff.",
    },
  );

  const register = server.registerTool.bind(server);
  registerHealthTool(register, apiClient, logger, limits);
  registerIngestRepositoryTool(register, apiClient, logger, limits);
  registerAnalyzePatchTool(register, apiClient, logger, limits);
  registerBuildContextPackTool(register, apiClient, logger, limits);

  return server;
}
