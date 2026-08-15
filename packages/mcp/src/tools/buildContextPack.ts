import { z } from "zod";

import { PatchDocketApiClient } from "../client.js";
import type { Logger } from "../logger.js";
import type { McpLimits } from "../limits.js";
import { textResult, errorResult } from "../toolResult.js";
import type { ToolRegistrar } from "./types.js";

/**
 * `build_context_pack` renders a deterministic, budgeted context pack for a
 * patch: the source snippets and test obligations a reviewer (human or AI)
 * needs, in either JSON or Markdown, bounded by `maxCharacters`/`maxTokens`.
 *
 * This wraps the PatchDocket API's `/v1/context-pack` endpoint; the pack's
 * own hash (`packHash`) lets a caller verify the pack was not altered after
 * generation.
 */
export function registerBuildContextPackTool(
  register: ToolRegistrar,
  apiClient: PatchDocketApiClient,
  logger: Logger,
  limits: McpLimits,
): void {
  register(
    "build_context_pack",
    {
      title: "Build PatchDocket context pack",
      description:
        "Builds a deterministic, budgeted context pack (source snippets, test obligations, and evidence paths) for a patch, rendered as JSON or Markdown. Use this to hand a reviewer or AI assistant exactly the context a patch needs, bounded by maxCharacters/maxTokens.",
      inputSchema: {
        repositoryPath: z.string().min(1).describe("Path to the repository, resolved by the PatchDocket API process."),
        revision: z.string().min(1).describe("Revision the diff applies against (e.g. a commit SHA)."),
        unifiedDiff: z
          .string()
          .min(1)
          .max(limits.maxDiffCharacters, {
            message: `unifiedDiff exceeds the ${limits.maxDiffCharacters} character limit (PATCHDOCKET_MCP_MAX_DIFF_CHARS)`,
          })
          .describe("Unified diff (as produced by `git diff`) to build a context pack for."),
        maxDepth: z.number().int().min(1).max(8).optional().describe("Maximum reverse-traversal depth from changed symbols (1-8)."),
        contextTokenBudget: z
          .number()
          .int()
          .min(128)
          .max(100_000)
          .optional()
          .describe("Approximate token budget guiding how many context/test results feed the pack (128-100000)."),
        format: z
          .enum(["json", "markdown"])
          .optional()
          .describe("Output format. Defaults to json."),
        maxCharacters: z
          .number()
          .int()
          .min(256)
          .max(100_000)
          .optional()
          .describe("Maximum total source-snippet characters included in the pack (256-100000)."),
        maxTokens: z
          .number()
          .int()
          .min(64)
          .max(25_000)
          .optional()
          .describe("Maximum estimated total snippet tokens included in the pack (64-25000)."),
      },
    },
    async (args) => {
      try {
        const { text } = await apiClient.buildContextPack({
          repositoryPath: args.repositoryPath,
          revision: args.revision,
          unifiedDiff: args.unifiedDiff,
          ...(args.maxDepth === undefined ? {} : { maxDepth: args.maxDepth }),
          ...(args.contextTokenBudget === undefined ? {} : { contextTokenBudget: args.contextTokenBudget }),
          ...(args.format === undefined ? {} : { format: args.format }),
          ...(args.maxCharacters === undefined ? {} : { maxCharacters: args.maxCharacters }),
          ...(args.maxTokens === undefined ? {} : { maxTokens: args.maxTokens }),
        });
        return textResult(text, limits);
      } catch (error) {
        return errorResult(error, logger);
      }
    },
  );
}
