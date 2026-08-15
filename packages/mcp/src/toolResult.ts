/**
 * Shared helpers for turning API responses (and API errors) into MCP tool
 * results, with response-size bounds and explicit error surfacing applied
 * uniformly across tools.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { PatchDocketApiError } from "./client.js";
import type { Logger } from "./logger.js";
import { truncateText, type McpLimits } from "./limits.js";

export function jsonResult(value: unknown, limits: McpLimits): CallToolResult {
  const { text, truncated } = truncateText(JSON.stringify(value, null, 2), limits.maxResponseCharacters);
  return {
    content: [{ type: "text", text }],
    ...(truncated ? { _meta: { patchdocket: { truncated: true } } } : {}),
  };
}

export function textResult(text: string, limits: McpLimits): CallToolResult {
  const bounded = truncateText(text, limits.maxResponseCharacters);
  return {
    content: [{ type: "text", text: bounded.text }],
    ...(bounded.truncated ? { _meta: { patchdocket: { truncated: true } } } : {}),
  };
}

/**
 * Converts a caught error into an explicit, structured `isError` tool
 * result. PatchDocket API errors (HTTP failures, network failures, or
 * timeouts) are surfaced with their status/code/details; anything else is
 * reported as an internal MCP server error without leaking a raw stack
 * trace into the tool response (the stack is still logged to stderr).
 */
export function errorResult(error: unknown, logger: Logger): CallToolResult {
  if (error instanceof PatchDocketApiError) {
    logger.error("PatchDocket API call failed", {
      kind: error.kind,
      statusCode: error.statusCode,
      code: error.code,
    });
    const body: Record<string, unknown> = {
      error: {
        kind: error.kind,
        message: error.message,
        ...(error.statusCode === undefined ? {} : { statusCode: error.statusCode }),
        ...(error.code === undefined ? {} : { code: error.code }),
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(body, null, 2) }],
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  logger.error("Unexpected error handling tool call", { message, stack: error instanceof Error ? error.stack : undefined });
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(
          { error: { kind: "internal", message: `PatchDocket MCP server error: ${message}` } },
          null,
          2,
        ),
      },
    ],
  };
}
