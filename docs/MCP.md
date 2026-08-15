# PatchDocket MCP server

`@patchproof/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP)
stdio server that exposes PatchDocket's graph-proven context and test
obligations to any MCP-compatible editor or agent (VS Code, GitHub Copilot,
Cursor, Claude Desktop, and others). It is a thin, validated wrapper over the
existing local PatchDocket API (`@patchproof/api`) -- it does not talk to
HydraDB, the analyzer, or the filesystem directly, and it does not execute
shell commands.

> **Package scope.** The public product is **PatchDocket**. The internal npm
> scope remains `@patchproof` for compatibility; every user-facing tool name,
> description, and log line uses PatchDocket.

## Architecture

```text
Editor / AI agent  <--stdio (JSON-RPC over MCP)-->  packages/mcp (this package)
                                                            |
                                                      HTTP (fetch)
                                                            v
                                                 PatchDocket API (apps/api)
                                                            |
                                                            v
                                                      HydraDB graph store
```

The MCP server never bypasses the API to query the graph directly, and it
never shells out. `repositoryPath` values are forwarded as plain strings to
the API process, which resolves and reads them on its own host -- the MCP
process itself does not read the filesystem.

## Tools

All four tools are curated, validated wrappers over specific API endpoints --
there is no generic "run a query" or "run a command" tool.

| Tool | Wraps | Purpose |
| --- | --- | --- |
| `health` | `GET /health` | Checks whether the PatchDocket API and its graph store are reachable. Call this first. |
| `ingest_repository` | `POST /v1/repositories/ingest` | Analyzes a local repository into the graph store, without a diff. |
| `analyze_patch` | `POST /v1/patches/analyze` or `/v1/patches/analyze-ingested` | Maps a unified diff to changed symbols. Supply `repositoryId` from ingestion to reuse the persistent graph. |
| `build_context_pack` | `POST /v1/context-pack` | Renders a deterministic, budgeted context pack (JSON or Markdown) for a patch. |

### `health`

No input. Returns `{ status, hydraDb, version }`.

### `ingest_repository`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `repositoryPath` | string | yes | Path resolved by the API process. |
| `revision` | string | no | Revision label to tag the graph with. |

### `analyze_patch`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `repositoryPath` | string | one of path/ID | Analyzes and ingests this checkout before retrieval. |
| `repositoryId` | string | one of path/ID | Reuses the revision-matched graph returned by `ingest_repository`. |
| `revision` | string | yes | |
| `unifiedDiff` | string | yes | Bounded by `PATCHDOCKET_MCP_MAX_DIFF_CHARS` (default 2,000,000 chars). |
| `maxDepth` | integer 1-8 | no | Max reverse-traversal depth. |
| `contextTokenBudget` | integer 128-100000 | no | Guides how many context/test results come back. |

The response's `context` and `tests` arrays are truncated to
`PATCHDOCKET_MCP_MAX_LIST_ITEMS` entries (default 50); a `truncation` field
is added when that happens, so a caller can never mistake a truncated list
for the complete result.

### `build_context_pack`

Uses `repositoryPath`, `revision`, `unifiedDiff`, `maxDepth`, and
`contextTokenBudget` from the source-analysis mode of `analyze_patch`, plus:

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `format` | `"json"` \| `"markdown"` | no | Defaults to `json`. |
| `maxCharacters` | integer 256-100000 | no | Total source-snippet character budget. |
| `maxTokens` | integer 64-25000 | no | Total estimated snippet token budget. |

The pack includes a `packHash` that lets a caller verify it wasn't altered
after generation (see `docs/CONTEXT_PACK.md`).

## Validation and bounds

* Every tool input is validated with a [Zod](https://zod.dev) schema mirroring
  the API's own bounds (`maxDepth` 1-8, `contextTokenBudget` 128-100000,
  `maxCharacters` 256-100000, `maxTokens` 64-25000) -- invalid input is
  rejected before it ever reaches the API.
* Response sizes are additionally bounded on the MCP side, independent of the
  API's own budgets, because tool results are typically rendered inline in an
  editor/chat context:
  * `PATCHDOCKET_MCP_MAX_DIFF_CHARS` (default `2000000`) -- rejects
    `unifiedDiff` inputs above this size.
  * `PATCHDOCKET_MCP_MAX_LIST_ITEMS` (default `50`) -- truncates
    `context`/`tests` arrays in `analyze_patch` results.
  * `PATCHDOCKET_MCP_MAX_RESPONSE_CHARS` (default `200000`) -- hard ceiling on
    any single tool response's text content; truncation is marked explicitly.
* API errors (non-2xx responses, network failures, timeouts) are surfaced as
  explicit `isError: true` tool results carrying the API's own `code`,
  `message`, and `details` -- they are never swallowed or turned into a
  generic failure.
* Nothing is written to stdout except framed JSON-RPC messages. All logging
  goes to stderr (`src/logger.ts`), and the stdio entrypoint additionally
  redirects any accidental `console.log`/`console.info`/`console.warn` calls
  to stderr as a defense-in-depth measure (`guardStdoutFromConsoleLogging`).
* The MCP server accepts no shell commands and does not read the filesystem
  itself; `repositoryPath` is forwarded verbatim to the PatchDocket API.

## Setup

1. Build the package (and its `@patchproof/shared` dependency):

   ```bash
   npm run build -w @patchproof/shared
   npm run build -w @patchproof/mcp
   ```

2. Start the PatchDocket API the MCP server will wrap (see the root
   `README.md` for full local setup, e.g. `docker compose up` or
   `npm run dev -w @patchproof/api`). By default the MCP server expects it at
   `http://127.0.0.1:3001`.

3. Point your editor at `packages/mcp/dist/bin.js` (see below).

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PATCHDOCKET_API_URL` | `http://127.0.0.1:3001` | Base URL of the PatchDocket API. |
| `PATCHDOCKET_API_TIMEOUT_MS` | `30000` | Per-request timeout to the API. |
| `PATCHDOCKET_MCP_LOG_LEVEL` | `info` | One of `silent`, `error`, `warn`, `info`, `debug`. Always writes to stderr. |
| `PATCHDOCKET_MCP_MAX_DIFF_CHARS` | `2000000` | Max accepted `unifiedDiff` length. |
| `PATCHDOCKET_MCP_MAX_LIST_ITEMS` | `50` | Max `context`/`tests` entries per `analyze_patch` response. |
| `PATCHDOCKET_MCP_MAX_RESPONSE_CHARS` | `200000` | Max characters in any single tool response. |

No secrets are required to run the MCP server itself; it does not perform
authentication against the PatchDocket API in this configuration.

### VS Code

A ready-to-use example is committed at [`/.vscode/mcp.json`](../.vscode/mcp.json):

```json
{
  "servers": {
    "patchdocket": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/packages/mcp/dist/bin.js"],
      "env": {
        "PATCHDOCKET_API_URL": "http://127.0.0.1:3001"
      }
    }
  }
}
```

### Cursor / Claude Desktop / other `mcpServers`-style clients

Most other MCP clients (Cursor's `.cursor/mcp.json`, Claude Desktop's
`claude_desktop_config.json`, and GitHub Copilot's
`~/.copilot/mcp-config.json`) use an `mcpServers` top-level key instead of
VS Code's `servers`:

```json
{
  "mcpServers": {
    "patchdocket": {
      "command": "node",
      "args": ["/absolute/path/to/repo/packages/mcp/dist/bin.js"],
      "env": {
        "PATCHDOCKET_API_URL": "http://127.0.0.1:3001"
      }
    }
  }
}
```

Use an absolute path in `args` for clients that don't expand
`${workspaceFolder}`.

## Testing

```bash
npm run test -w @patchproof/mcp
```

This builds the package and runs protocol-level tests against an in-process
mock PatchDocket API (`src/test/mockApi.ts`), covering:

* **Tool discovery** -- the server exposes exactly `health`,
  `ingest_repository`, `analyze_patch`, and `build_context_pack`, with the
  expected required/optional input fields.
* **A live-shaped tool call** -- `analyze_patch` and `build_context_pack`
  round-trip a realistic request/response through the real Zod validation
  and API client code.
* **API error propagation** -- both HTTP-level errors (status/code/message
  from the API) and network-level failures (unreachable API) surface as
  explicit `isError` results with structured detail, never a swallowed or
  generic failure.
* **Stdout framing discipline** -- a real child process running the built
  `dist/bin.js` is driven over an actual stdio pipe (`StdioClientTransport`),
  confirming tool discovery and a tool call round-trip cleanly (any stray
  byte on stdout would break JSON-RPC framing and fail the call) while
  server logs are captured separately on stderr.

## Limitations

* **Local, trusted repository paths only.** `repositoryPath` is resolved by
  the PatchDocket API process on its own host with no path sandboxing beyond
  what the API/analyzer already performs. This is appropriate for a local
  developer machine running its own API instance. **If you deploy the
  PatchDocket API somewhere shared or remote, you must add your own
  authorization/isolation in front of it** -- neither this MCP server nor the
  API endpoints it wraps perform authentication, and a client that can reach
  the API can ask it to analyze any path the API process can read.
* **No authentication in the MCP layer.** The MCP server itself never
  prompts for or manages credentials; it simply forwards requests to
  whatever `PATCHDOCKET_API_URL` is configured.
* **stdio transport only.** There is currently no HTTP/SSE transport; the
  server is designed to be spawned as a local child process by an editor.
* **Bounded, not streaming, responses.** Tool calls are synchronous
  request/response, bounded by `PATCHDOCKET_API_TIMEOUT_MS` and the
  response-size limits above; there is no partial/streaming result delivery.
* **No resources or prompts.** Only the four tools above are registered;
  the server does not expose MCP resources or prompt templates.
