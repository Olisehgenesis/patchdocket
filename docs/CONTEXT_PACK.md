# PatchDocket context packs

`@patchproof/context-pack` turns a `PatchAnalysis` and a repository checkout into a deterministic, IDE-consumable context pack. A pack contains:

- a stable summary of changed symbols and graph-derived context obligations;
- ordered, deduplicated source snippets constrained by character and estimated-token budgets;
- owed test commands;
- complete graph evidence paths, including node, edge, confidence, and source-evidence locations;
- unsupported changes;
- explicit resolution records for every requested source location;
- provenance, an analysis digest, and a SHA-256 pack hash.
- a source fingerprint over every resolved evidence location, including content
  excluded by the requested output budget.

The generator does not include wall-clock generation time or the analyzer's elapsed duration in the hash. The same semantic analysis, repository contents, and budget produce byte-identical JSON and Markdown.

## Library API

```ts
import type { PatchAnalysis } from "@patchproof/shared";
import {
  buildContextPack,
  renderContextPackJson,
  renderContextPackMarkdown,
  verifyContextPackHash,
} from "@patchproof/context-pack";

const analysis: PatchAnalysis = await getAnalysis();
const pack = await buildContextPack(analysis, {
  repositoryPath: "/path/to/checkout",
  maxCharacters: 16_000,
  maxTokens: 4_000,
});

const json = renderContextPackJson(pack);
const markdown = renderContextPackMarkdown(pack);
verifyContextPackHash(pack); // true
```

`maxTokens` uses a documented deterministic estimate of four Unicode characters per token. Both limits are enforced independently. A high-priority location that is larger than the remaining budget is truncated; later locations become `budget-excluded` after the budget is exhausted.

Source order is:

1. changed symbols;
2. context obligations, descending by graph score;
3. owed tests;
4. node and edge evidence locations;
5. unsupported changes.

Ties are resolved by repository-relative path and line range. The same path and exact line range is emitted once even when several obligations reference it; all references remain on the snippet and location-resolution record.

## CLI

Build the package, then run:

```sh
npm run build --prefix packages/context-pack
node packages/context-pack/dist/cli.js analysis.json /path/to/checkout \
  --format json \
  --max-characters 16000 \
  --max-tokens 4000
```

Installed workspace binaries use the same interface:

```sh
patchdocket-context-pack <analysis.json|-> <repository> [options]
```

Options:

- `--format json|markdown` selects stdout/file content; JSON is the default.
- `--output <path>` writes to a file instead of stdout.
- `--max-characters <count>` sets the source character limit.
- `--max-tokens <count>` sets the estimated-token limit.
- `-` as the analysis path reads `PatchAnalysis` JSON from stdin.

Errors and usage diagnostics go to stderr. JSON output is canonicalized by recursively sorting object keys, so it can be cached or compared byte-for-byte.

## Source safety and freshness

Every source path is treated as untrusted analysis data. The generator rejects empty paths, absolute POSIX or Windows paths, NUL bytes, parent-directory segments, resolved paths outside the repository, and symlinks whose canonical target is outside the repository. It opens only canonical regular files under the canonical repository root with no-follow semantics, then verifies the opened file's device/inode and canonical path before reading from the descriptor. This also rejects paths changed during validation.

No source location disappears silently. `sourceLocations`, changed-symbol summaries, context entries, tests, and unsupported changes expose one of:

| Status | Meaning |
| --- | --- |
| `included` | Source was read and emitted as a snippet. |
| `budget-excluded` | Source was valid, but no budget remained. |
| `missing` | The analyzed file no longer exists. |
| `stale` | The analyzed line range is invalid or beyond the current file. |
| `unsafe` | Reading the path would violate repository confinement. |
| `unreadable` | The path is not a regular readable file. |

`PatchAnalysis` carries line locations rather than source-content hashes, so freshness detection is intentionally limited to missing files and invalid current line ranges. Callers that need content-level staleness should ensure the checkout matches `analysis.revision` before generation.

The HTTP API adds a stronger guard for cached UI exports: it records the source
fingerprint at analysis time and rejects export with `SOURCE_CHANGED` if any
referenced content differs. Standalone library callers should still ensure their
checkout matches `analysis.revision`.

## HTTP API

`POST /v1/context-pack` accepts the patch-analysis request plus:

- `analysisId`: optional ID returned by patch analysis; when supplied, the API
  exports that exact bounded cached analysis rather than running analysis again;
- `format`: `json` (default) or `markdown`;
- `maxCharacters`: 256-100,000;
- `maxTokens`: 64-25,000.

The server performs live analysis, persists and traverses the HydraDB graph, then
builds the pack from the analyzed checkout. JSON responses use
`application/json`; Markdown uses `text/markdown`. Both include an
`ETag: "sha256-<packHash>"` header.

The local hackathon API accepts repository paths because it runs against a
loopback-only development environment. A hosted deployment must authorize the
selected repository root before analysis. Package-level source confinement
protects individual reads but is not repository-selection authorization.

For cache keys and ETags, use `pack.packHash` (for example, `ETag: "sha256-<packHash>"`). Return the rendered JSON string rather than serializing the object again when byte-stable responses are required.
