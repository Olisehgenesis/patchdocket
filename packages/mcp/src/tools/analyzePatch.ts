import { z } from "zod";
import type { PatchAnalysis } from "@patchproof/shared";

import { PatchDocketApiClient } from "../client.js";
import type { Logger } from "../logger.js";
import { truncateList, type McpLimits } from "../limits.js";
import { jsonResult, errorResult } from "../toolResult.js";
import type { ToolRegistrar } from "./types.js";

/**
 * `analyze_patch` maps a unified diff onto PatchDocket's graph and returns
 * the context a reviewer must inspect and the tests the patch must pass,
 * each backed by an evidence path rather than a similarity heuristic.
 *
 * The `context`/`tests` lists are truncated to
 * `PATCHDOCKET_MCP_MAX_LIST_ITEMS` entries (default 50) to keep tool
 * responses bounded; an `omitted` count is included when truncation occurs.
 */
export function registerAnalyzePatchTool(
  register: ToolRegistrar,
  apiClient: PatchDocketApiClient,
  logger: Logger,
  limits: McpLimits,
): void {
  register(
    "analyze_patch",
    {
      title: "Analyze patch against PatchDocket graph",
      description:
        "Maps a unified diff to changed symbols in a repository's PatchDocket graph and returns graph-backed context obligations and test obligations, plus any changes static analysis could not support.",
      inputSchema: {
        repositoryPath: z
          .string()
          .min(1)
          .optional()
          .describe("Path to analyze and ingest. Provide this or repositoryId, but not both."),
        repositoryId: z
          .string()
          .min(1)
          .optional()
          .describe("ID returned by ingest_repository. Uses the persistent graph without re-analyzing source."),
        revision: z.string().min(1).describe("Revision the diff applies against (e.g. a commit SHA)."),
        unifiedDiff: z
          .string()
          .min(1)
          .max(limits.maxDiffCharacters, {
            message: `unifiedDiff exceeds the ${limits.maxDiffCharacters} character limit (PATCHDOCKET_MCP_MAX_DIFF_CHARS)`,
          })
          .describe("Unified diff (as produced by `git diff`) to analyze."),
        maxDepth: z
          .number()
          .int()
          .min(1)
          .max(8)
          .optional()
          .describe("Maximum reverse-traversal depth from changed symbols (1-8)."),
        contextTokenBudget: z
          .number()
          .int()
          .min(128)
          .max(100_000)
          .optional()
          .describe("Approximate token budget guiding how many context/test results are returned (128-100000)."),
      },
    },
    async (args) => {
      try {
        if ((args.repositoryPath === undefined) === (args.repositoryId === undefined)) {
          throw new Error("Provide exactly one of repositoryPath or repositoryId");
        }
        const bounds = {
          revision: args.revision,
          unifiedDiff: args.unifiedDiff,
          ...(args.maxDepth === undefined ? {} : { maxDepth: args.maxDepth }),
          ...(args.contextTokenBudget === undefined ? {} : { contextTokenBudget: args.contextTokenBudget }),
        };
        let analysis: PatchAnalysis;
        if (args.repositoryId !== undefined) {
          analysis = await apiClient.analyzeIngestedPatch({
            repositoryId: args.repositoryId,
            ...bounds,
          });
        } else if (args.repositoryPath !== undefined) {
          analysis = await apiClient.analyzePatch({
            repositoryPath: args.repositoryPath,
            ...bounds,
          });
        } else {
          throw new Error("repositoryPath or repositoryId is required");
        }
        return jsonResult(bound(analysis, limits.maxListItems), limits);
      } catch (error) {
        return errorResult(error, logger);
      }
    },
  );
}

function bound(analysis: PatchAnalysis, maxListItems: number): unknown {
  const context = truncateList(analysis.context, maxListItems);
  const tests = truncateList(analysis.tests, maxListItems);
  return {
    ...analysis,
    context: context.items,
    tests: tests.items,
    ...(context.omitted > 0 || tests.omitted > 0
      ? {
          truncation: {
            ...(context.omitted > 0 ? { contextOmitted: context.omitted } : {}),
            ...(tests.omitted > 0 ? { testsOmitted: tests.omitted } : {}),
          },
        }
      : {}),
  };
}
