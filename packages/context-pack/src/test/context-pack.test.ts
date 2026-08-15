import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, test } from "node:test";
import type {
  GraphNode,
  PatchAnalysis,
  SourceLocation,
} from "@patchproof/shared";
import {
  buildContextPack,
  renderContextPackJson,
  renderContextPackMarkdown,
  verifyContextPackHash,
} from "../index.js";

const execFileAsync = promisify(execFile);
const fixtures: string[] = [];

async function temporaryDirectory(prefix = "patchproof-context-pack-"): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  fixtures.push(root);
  return root;
}

async function fixture(files: Record<string, string>): Promise<string> {
  const root = await temporaryDirectory();
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      const target = path.join(root, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
    }),
  );
  return root;
}

afterEach(async () => {
  await Promise.all(
    fixtures.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

function location(
  pathValue: string,
  startLine = 1,
  endLine = startLine,
): SourceLocation {
  return { path: pathValue, startLine, endLine };
}

function node(
  id: string,
  label: string,
  locationValue?: SourceLocation,
): GraphNode {
  return {
    id,
    kind: "symbol",
    label,
    ...(locationValue === undefined ? {} : { location: locationValue }),
  };
}

function analysis(overrides: Partial<PatchAnalysis> = {}): PatchAnalysis {
  return {
    analysisId: "analysis-1",
    repositoryId: "repo-1",
    revision: "abc123",
    changedSymbols: [],
    context: [],
    tests: [],
    unsupportedChanges: [],
    metrics: {
      analyzedAt: "2026-01-01T00:00:00.000Z",
      durationMs: 42,
      graphNodeCount: 3,
      graphEdgeCount: 2,
    },
    ...overrides,
  };
}

test("builds deterministic packs with summaries, commands, and exact evidence", async () => {
  const sourceLocation = location("src/service.ts", 1, 3);
  const testLocation = location("src/service.test.ts", 1, 2);
  const changedNode = node("symbol-service", "Service.run", sourceLocation);
  const testNode = { ...node("test-service", "runs service", testLocation), kind: "test" as const };
  const input = analysis({
    changedSymbols: [
      {
        symbolId: changedNode.id,
        changeKind: "modified",
        location: sourceLocation,
      },
    ],
    context: [
      {
        node: changedNode,
        reason: "Directly changed",
        score: 0.9,
        path: {
          nodes: [changedNode],
          edges: [],
          score: 0.9,
          reason: "Changed symbol",
        },
      },
    ],
    tests: [
      {
        test: testNode,
        command: "node --test src/service.test.ts",
        reason: "Covers the changed symbol",
        path: {
          nodes: [changedNode, testNode],
          edges: [
            {
              id: "edge-covers",
              kind: "COVERS",
              from: testNode.id,
              to: changedNode.id,
              confidence: 1,
              evidence: testLocation,
            },
          ],
          score: 0.8,
          reason: "Coverage edge",
        },
      },
    ],
  });
  const root = await fixture({
    "src/service.ts": "export function run() {\n  return 1;\n}",
    "src/service.test.ts": "test('run', () => {\n});",
  });

  const first = await buildContextPack(input, { repositoryPath: root });
  const second = await buildContextPack(input, { repositoryPath: root });

  assert.deepEqual(first, second);
  assert.equal(first.changedSymbols[0]?.label, "Service.run");
  assert.equal(first.owedTests[0]?.command, "node --test src/service.test.ts");
  assert.equal(first.evidencePaths[1]?.edges[0]?.id, "edge-covers");
  assert.equal(first.evidencePaths[1]?.edges[0]?.evidence?.path, "src/service.test.ts");
  assert.equal(verifyContextPackHash(first), true);
  assert.equal(
    verifyContextPackHash({ ...first, packHash: "0".repeat(64) }),
    false,
  );
  assert.equal(renderContextPackJson(first), renderContextPackJson(second));
  assert.match(renderContextPackMarkdown(first), /## Exact evidence paths/u);
  assert.match(renderContextPackMarkdown(first), /src\/service\.ts:1-3/u);
  assert.match(renderContextPackMarkdown(first), /node --test src\/service\.test\.ts/u);
});

test("canonicalizes unordered analysis collections before hashing", async () => {
  const root = await fixture({
    "a.ts": "export const a = 1;",
    "b.ts": "export const b = 2;",
  });
  const changedSymbols = [
    { symbolId: "a", changeKind: "modified" as const, location: location("a.ts") },
    { symbolId: "b", changeKind: "modified" as const, location: location("b.ts") },
  ];
  const unsupportedChanges = [location("a.ts"), location("b.ts")];
  const first = await buildContextPack(
    analysis({ changedSymbols, unsupportedChanges }),
    { repositoryPath: root },
  );
  const second = await buildContextPack(
    analysis({
      changedSymbols: [...changedSymbols].reverse(),
      unsupportedChanges: [...unsupportedChanges].reverse(),
    }),
    { repositoryPath: root },
  );

  assert.deepEqual(first, second);
  assert.equal(first.packHash, second.packHash);
});

test("enforces token and character budgets by truncating ordered source", async () => {
  const root = await fixture({
    "large.ts": "abcdefghijklmnopqrstuvwxyz",
    "later.ts": "later source",
  });
  const input = analysis({
    changedSymbols: [
      { symbolId: "large", changeKind: "modified", location: location("large.ts") },
      { symbolId: "later", changeKind: "modified", location: location("later.ts") },
    ],
  });

  const pack = await buildContextPack(input, {
    repositoryPath: root,
    maxCharacters: 20,
    maxTokens: 2,
  });

  assert.equal(pack.budget.usedCharacters, 8);
  assert.equal(pack.budget.estimatedTokens, 2);
  assert.equal(pack.snippets[0]?.content, "abcdefgh");
  assert.equal(pack.snippets[0]?.truncated, true);
  assert.equal(pack.sourceLocations[1]?.status, "budget-excluded");

  const characterLimitedPack = await buildContextPack(input, {
    repositoryPath: root,
    maxCharacters: 5,
    maxTokens: 100,
  });
  assert.equal(characterLimitedPack.budget.usedCharacters, 5);
  assert.equal(characterLimitedPack.snippets[0]?.content, "abcde");
});

test("deduplicates a location referenced by changed, context, test, and evidence", async () => {
  const sharedLocation = location("shared.ts", 1, 2);
  const sharedNode = node("shared", "shared", sharedLocation);
  const root = await fixture({ "shared.ts": "export const shared = 1;\nshared;" });
  const input = analysis({
    changedSymbols: [
      { symbolId: "shared", changeKind: "modified", location: sharedLocation },
    ],
    context: [
      {
        node: sharedNode,
        reason: "Changed",
        score: 1,
        path: { nodes: [sharedNode], edges: [], score: 1, reason: "Direct" },
      },
    ],
    tests: [
      {
        test: { ...sharedNode, kind: "test", id: "shared-test" },
        command: "npm test",
        reason: "Same fixture location",
        path: { nodes: [sharedNode], edges: [], score: 1, reason: "Coverage" },
      },
    ],
  });

  const pack = await buildContextPack(input, { repositoryPath: root });

  assert.equal(pack.snippets.length, 1);
  assert.equal(pack.sourceLocations.length, 1);
  assert.ok((pack.snippets[0]?.references.length ?? 0) >= 4);
});

test("blocks traversal, absolute paths, and symlinks escaping the repository", async () => {
  const root = await fixture({ "safe.ts": "safe" });
  const outside = await temporaryDirectory("patchproof-context-pack-outside-");
  const outsideFile = path.join(outside, "secret.ts");
  await writeFile(outsideFile, "do not read", "utf8");
  await symlink(outsideFile, path.join(root, "link.ts"));
  const input = analysis({
    changedSymbols: [
      { symbolId: "traversal", changeKind: "modified", location: location("../secret.ts") },
      { symbolId: "absolute", changeKind: "modified", location: location(outsideFile) },
      { symbolId: "symlink", changeKind: "modified", location: location("link.ts") },
    ],
  });

  const pack = await buildContextPack(input, { repositoryPath: root });

  assert.equal(pack.snippets.length, 0);
  assert.deepEqual(
    pack.sourceLocations.map((entry) => entry.status),
    ["unsafe", "unsafe", "unsafe"],
  );
  assert.doesNotMatch(renderContextPackJson(pack), /do not read/u);
});

test("surfaces missing and stale source locations instead of omitting them", async () => {
  const root = await fixture({ "short.ts": "one line" });
  const input = analysis({
    changedSymbols: [
      { symbolId: "missing", changeKind: "deleted", location: location("gone.ts") },
      { symbolId: "stale", changeKind: "modified", location: location("short.ts", 3, 4) },
    ],
  });

  const pack = await buildContextPack(input, { repositoryPath: root });

  assert.deepEqual(
    pack.sourceLocations.map((entry) => entry.status),
    ["missing", "stale"],
  );
  assert.match(pack.sourceLocations[1]?.detail ?? "", /outside the current file/u);
  assert.equal(pack.changedSymbols[0]?.sourceStatus, "missing");
  assert.equal(pack.changedSymbols[1]?.sourceStatus, "stale");
});

test("retains unsupported changes with exact locations and source status", async () => {
  const root = await fixture({ "config.json": "{\n  \"enabled\": true\n}" });
  const input = analysis({
    unsupportedChanges: [location("config.json", 2, 2)],
  });

  const pack = await buildContextPack(input, { repositoryPath: root });

  assert.deepEqual(pack.unsupportedChanges, [
    {
      location: location("config.json", 2, 2),
      sourceStatus: "included",
      snippetId: pack.snippets[0]?.id,
    },
  ]);
  assert.match(renderContextPackMarkdown(pack), /config\.json:2-2/u);
});

test("CLI emits the same deterministic JSON schema", async () => {
  const root = await fixture({ "value.ts": "export const value = 1;" });
  const input = analysis({
    changedSymbols: [
      { symbolId: "value", changeKind: "modified", location: location("value.ts") },
    ],
  });
  const analysisPath = path.join(root, "analysis.json");
  await writeFile(analysisPath, JSON.stringify(input), "utf8");
  const cliPath = new URL("../cli.js", import.meta.url);

  const { stdout } = await execFileAsync(process.execPath, [
    cliPath.pathname,
    analysisPath,
    root,
    "--max-tokens",
    "1",
  ]);
  const output = JSON.parse(stdout) as { schemaVersion: string; packHash: string };

  assert.equal(output.schemaVersion, "1.0");
  assert.match(output.packHash, /^[a-f0-9]{64}$/u);
});
