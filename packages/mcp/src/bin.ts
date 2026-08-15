#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createPatchDocketMcpServer } from "./server.js";
import { createLogger, guardStdoutFromConsoleLogging } from "./logger.js";
import { defaultApiBaseUrl } from "./client.js";

// The stdio transport uses stdout exclusively for framed JSON-RPC messages.
// Redirect any accidental console.log/console.info/console.warn calls (ours
// or a dependency's) to stderr before anything else can run.
guardStdoutFromConsoleLogging();

async function main(): Promise<void> {
  const logger = createLogger();
  const server = createPatchDocketMcpServer({ logger });
  const transport = new StdioServerTransport();

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  let shuttingDown = false;
  async function shutdown(): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Shutting down PatchDocket MCP server");
    await server.close();
    process.exit(0);
  }

  await server.connect(transport);
  logger.info("PatchDocket MCP server ready", { apiUrl: defaultApiBaseUrl() });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[patchdocket-mcp:fatal] ${message}\n`);
  process.exitCode = 1;
});
