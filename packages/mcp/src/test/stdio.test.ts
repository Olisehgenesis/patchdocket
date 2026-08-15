import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { startMockApi } from "./mockApi.js";

const binPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin.js");

test("stdio: real child process round-trips tool calls with clean stdout framing", async () => {
  const api = await startMockApi();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [binPath],
    env: {
      ...processEnvWithoutPatchDocketVars(),
      PATCHDOCKET_API_URL: api.url,
      PATCHDOCKET_MCP_LOG_LEVEL: "debug",
    },
    stderr: "pipe",
  });

  const stderrChunks: Buffer[] = [];
  transport.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

  const client = new Client({ name: "stdio-test-client", version: "0.0.0" });
  try {
    // If the child process ever wrote a non-JSON-RPC byte to stdout (a stray console.log, a
    // dependency banner, etc.), the transport's frame parser would fail and this call would
    // reject instead of returning a well-formed tool list -- so a clean round trip here is
    // itself evidence of stdout framing discipline.
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((tool) => tool.name).sort(),
      ["analyze_patch", "build_context_pack", "health", "ingest_repository"],
    );

    const result = await client.callTool({ name: "health", arguments: {} });
    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    const parsed = JSON.parse(content[0]?.text ?? "{}") as { status: string };
    assert.equal(parsed.status, "ok");
  } finally {
    await client.close();
    await api.close();
  }

  // All server-side logging must land on stderr, never stdout -- confirm the server actually
  // logged something (proving the logger runs) and that it went to the stream we piped here.
  const stderrText = Buffer.concat(stderrChunks).toString("utf8");
  assert.match(stderrText, /patchdocket-mcp/);
});

function processEnvWithoutPatchDocketVars(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("PATCHDOCKET_")) env[key] = value;
  }
  return env;
}
