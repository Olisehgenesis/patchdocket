import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { analyzeRepository, mapUnifiedDiffToSymbols } from "../index.js";

const fixtures: string[] = [];

async function fixture(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "patchproof-analyzer-"));
  fixtures.push(root);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(root, name), content);
  }
  return root;
}

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((directory) => rm(directory, { recursive: true })));
});

test("extracts deterministic repository facts", async () => {
  const root = await fixture({
    "handler.ts": [
      "export interface User { id: string }",
      "export class Service implements User {",
      "  id = 'service';",
      "  find() { return process.env.API_URL; }",
      "}",
      "export function handler() { return helper(); }",
      "function helper() { return new Service().find(); }",
      "export const alternate = () => helper();",
    ].join("\n"),
    "routes.ts": [
      "import { handler } from './handler.js';",
      "declare const app: { get(path: string, fn: () => unknown): void };",
      "app.get('/users', handler);",
    ].join("\n"),
    "handler.test.ts": [
      "import { handler } from './handler.js';",
      "test('handles users', () => handler());",
    ].join("\n"),
  });

  const first = await analyzeRepository({ repositoryPath: root, revision: "abc123" });
  const second = await analyzeRepository({ repositoryPath: root, revision: "abc123" });
  assert.deepEqual(first, second);

  const symbols = first.nodes.filter((node) => node.kind === "symbol");
  assert.ok(symbols.some((node) => node.metadata?.symbolKind === "interface"));
  assert.ok(symbols.some((node) => node.metadata?.symbolKind === "class"));
  assert.ok(symbols.some((node) => node.label === "Service.find"));
  assert.ok(first.nodes.some((node) => node.kind === "config" && node.label === "API_URL"));
  assert.ok(first.nodes.some((node) => node.kind === "entrypoint" && node.label === "GET /users"));
  assert.ok(first.nodes.some((node) => node.kind === "test" && node.label === "handles users"));
  assert.ok(first.edges.some((edge) => edge.kind === "IMPORTS"));
  assert.ok(first.edges.some((edge) => edge.kind === "CALLS"));
  assert.ok(first.edges.some((edge) => edge.kind === "READS_CONFIG"));
  assert.ok(first.edges.some((edge) => edge.kind === "DISPATCHES_TO"));
  assert.ok(first.edges.some((edge) => edge.kind === "IMPLEMENTS"));
  assert.equal(
    symbols.find((node) => node.label === "alternate")?.metadata?.exported,
    true,
  );
});

test("maps added and deleted diff lines to symbols", async () => {
  const root = await fixture({
    "math.ts": [
      "export function add(left: number, right: number) {",
      "  return left + right;",
      "}",
    ].join("\n"),
  });
  const graph = await analyzeRepository({ repositoryPath: root });
  const mapping = mapUnifiedDiffToSymbols(
    [
      "--- a/math.ts",
      "+++ b/math.ts",
      "@@ -1,3 +1,3 @@",
      " export function add(left: number, right: number) {",
      "-  return left + right;",
      "+  return Number(left) + right;",
      " }",
    ].join("\n"),
    graph.nodes,
  );

  assert.equal(mapping.changedSymbols.length, 1);
  assert.equal(mapping.changedSymbols[0]?.changeKind, "modified");
  assert.deepEqual(mapping.unsupportedChanges, []);
});

test("reports changed lines outside symbols as unsupported", () => {
  const mapping = mapUnifiedDiffToSymbols(
    [
      "--- a/constants.ts",
      "+++ b/constants.ts",
      "@@ -1 +1 @@",
      "-export const value = 1;",
      "+export const value = 2;",
    ].join("\n"),
    [],
  );
  assert.equal(mapping.changedSymbols.length, 0);
  assert.equal(mapping.unsupportedChanges.length, 2);
});
