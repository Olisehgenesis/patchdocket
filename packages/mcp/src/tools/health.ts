import { PatchDocketApiClient } from "../client.js";
import type { Logger } from "../logger.js";
import type { McpLimits } from "../limits.js";
import { jsonResult, errorResult } from "../toolResult.js";
import type { ToolRegistrar } from "./types.js";

/**
 * `health` reports whether the PatchDocket API (and, transitively, its graph
 * store) is reachable. Useful as a first call in a new editor session to
 * confirm PATCHDOCKET_API_URL is configured correctly before running
 * heavier tools.
 */
export function registerHealthTool(
  register: ToolRegistrar,
  apiClient: PatchDocketApiClient,
  logger: Logger,
  limits: McpLimits,
): void {
  register(
    "health",
    {
      title: "PatchDocket health",
      description:
        "Checks whether the PatchDocket API and its graph store are reachable. Call this first to verify PATCHDOCKET_API_URL is configured correctly.",
    },
    async () => {
      try {
        const health = await apiClient.health();
        return jsonResult(health, limits);
      } catch (error) {
        return errorResult(error, logger);
      }
    },
  );
}
