/**
 * Response-size and request-size bounds enforced by the MCP layer, on top of
 * (not instead of) the PatchDocket API's own validation. These exist because
 * MCP tool results are typically rendered inline in an editor/chat context,
 * where an unbounded response (a huge diff, a huge context pack) degrades the
 * experience or blows past a client's context window.
 *
 * All bounds are configurable via environment variables so operators can
 * tune them for their deployment without a code change.
 */

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export interface McpLimits {
  /** Maximum accepted length of a unifiedDiff argument, in characters. */
  maxDiffCharacters: number;
  /** Maximum number of items kept in list-shaped analysis fields (context, tests, etc.). */
  maxListItems: number;
  /** Hard ceiling on the size of any single tool response's text content, in characters. */
  maxResponseCharacters: number;
}

export function loadLimits(): McpLimits {
  return {
    maxDiffCharacters: envInt("PATCHDOCKET_MCP_MAX_DIFF_CHARS", 2_000_000),
    maxListItems: envInt("PATCHDOCKET_MCP_MAX_LIST_ITEMS", 50),
    maxResponseCharacters: envInt("PATCHDOCKET_MCP_MAX_RESPONSE_CHARS", 200_000),
  };
}

/**
 * Truncates an array to at most `limit` entries, returning both the
 * (possibly truncated) slice and how many entries were dropped.
 */
export function truncateList<T>(items: readonly T[], limit: number): { items: T[]; omitted: number } {
  if (items.length <= limit) return { items: [...items], omitted: 0 };
  return { items: items.slice(0, limit), omitted: items.length - limit };
}

/**
 * Truncates a text blob to at most `limit` characters, appending a clear
 * marker so a caller can never mistake truncated output for the complete
 * response.
 */
export function truncateText(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  const marker = `\n\n[patchdocket-mcp: response truncated at ${limit} characters; ${text.length - limit} characters omitted]`;
  return { text: text.slice(0, Math.max(0, limit - marker.length)) + marker, truncated: true };
}
