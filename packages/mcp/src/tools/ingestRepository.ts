import { z } from "zod";

import { PatchDocketApiClient } from "../client.js";
import type { Logger } from "../logger.js";
import type { McpLimits } from "../limits.js";
import { jsonResult, errorResult } from "../toolResult.js";
import type { ToolRegistrar } from "./types.js";

/**
 * `ingest_repository` analyzes a local repository into PatchDocket's graph
 * store, without requiring a patch diff. Useful to warm the graph ahead of
 * time, or to inspect ingestion size (node/edge counts) for a repository.
 *
 * `repositoryPath` is a local, trusted filesystem path resolved by the
 * PatchDocket API process itself -- the MCP server never executes shell
 * commands or reads the filesystem directly. See docs/MCP.md for the
 * authorization requirements that apply if the API is exposed beyond a
 * local, single-user development machine.
 */
export function registerIngestRepositoryTool(
  register: ToolRegistrar,
  apiClient: PatchDocketApiClient,
  logger: Logger,
  limits: McpLimits,
): void {
  register(
    "ingest_repository",
    {
      title: "Ingest repository into PatchDocket",
      description:
        "Analyzes a local TypeScript repository into PatchDocket's graph store (symbols, files, entrypoints, config, tests, and their relationships), without requiring a patch diff. repositoryPath must be a path on the machine running the PatchDocket API.",
      inputSchema: {
        repositoryPath: z
          .string()
          .min(1)
          .describe("Absolute or API-process-relative path to the repository to analyze."),
        revision: z
          .string()
          .min(1)
          .optional()
          .describe("Revision label to tag the ingested graph with (e.g. a commit SHA). Defaults to the API's own detection."),
      },
    },
    async (args) => {
      try {
        const response = await apiClient.ingestRepository({
          repositoryPath: args.repositoryPath,
          ...(args.revision === undefined ? {} : { revision: args.revision }),
        });
        return jsonResult(response, limits);
      } catch (error) {
        return errorResult(error, logger);
      }
    },
  );
}
