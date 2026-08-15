import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/** Convenience alias for `McpServer#registerTool`, used to type tool-registration helpers. */
export type ToolRegistrar = McpServer["registerTool"];
