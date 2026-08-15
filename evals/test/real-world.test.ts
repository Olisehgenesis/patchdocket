import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { realWorldToMarkdown, toJson } from "../src/report.js";
import {
  loadRealWorldManifest,
  scenarioFromManifest,
  summarizeRealWorldMethod,
  type RealWorldReport,
} from "../src/real-world.js";
import type { ScenarioMetrics } from "../src/types.js";

const manifestPath = path.resolve(
  import.meta.dirname,
  "../../../benchmarks/real-world/manifest.json",
);

function metric(
  id: string,
  overrides: Partial<ScenarioMetrics> = {},
): ScenarioMetrics {
  return {
    id,
    title: id,
    affectedContextRecallAtBudget: 0,
    affectedFileRecallAtBudget: 0,
    affectedSymbolRecallAtBudget: 1,
    owedTestPrecision: 1,
    owedTestRecall: 0,
    disconnectedHitRate: 0,
    retrievedContextFiles: [],
    retrievedTests: [],
    characters: 0,
    tokens: 0,
    latencyMs: 0,
    pathValidity: {
      status: "unavailable",
      claimedPaths: 0,
      validPaths: 0,
      invalidPaths: 0,
    },
    graphExecuted: false,
    changedSymbolCount: 0,
    unsupportedChangeCount: 0,
    ...overrides,
  };
}

test("loads real scenarios and converts curated file/test truth", async () => {
  const manifest = await loadRealWorldManifest(manifestPath);
  assert.equal(manifest.scenarios.length, 7);
  assert.equal(
    manifest.scenarios.filter(({ kind }) => kind === "positive").length,
    4,
  );
  const source = manifest.scenarios.find(
    ({ id }) => id === "stringify-json-preserves-input",
  );
  assert.ok(source);
  const scenario = scenarioFromManifest(source, "diff --git a/a b/a\n");
  assert.deepEqual(scenario.groundTruth.affectedFiles, [
    "library/src/actions/stringifyJson/stringifyJson.ts",
  ]);
  assert.deepEqual(scenario.groundTruth.owedTests, [
    "library/src/actions/stringifyJson/stringifyJson.test.ts",
  ]);
  assert.deepEqual(scenario.groundTruth.affectedSymbols, []);
});

test("separates positive recall from negative false-positive behavior", () => {
  const summary = summarizeRealWorldMethod(
    "graph",
    [
      metric("positive-a", {
        affectedFileRecallAtBudget: 1,
        owedTestPrecision: 1,
        owedTestRecall: 0.5,
      }),
      metric("positive-b", {
        affectedFileRecallAtBudget: 0.5,
        owedTestPrecision: 0.5,
        owedTestRecall: 1,
      }),
    ],
    [
      metric("negative-a", {
        retrievedContextFiles: ["unrelated.ts"],
        disconnectedHitRate: 0.5,
      }),
      metric("negative-b"),
    ],
  );
  assert.equal(summary.positive.affectedFileRecallAtBudget, 0.75);
  assert.equal(summary.positive.owedTestRecall, 0.75);
  assert.equal(summary.negative.anyContextRate, 0.5);
  assert.equal(summary.negative.anyTestRate, 0);
  assert.equal(summary.negative.anyRetrievalRate, 0.5);
  assert.equal(summary.negative.explicitDisconnectedHitRate, 0.25);
  assert.ok(!("affectedFileRecallAtBudget" in summary.negative));
});

test("serializes real-world reports deterministically without negative recall", () => {
  const method = summarizeRealWorldMethod(
    "graph",
    [metric("positive", { affectedFileRecallAtBudget: 1 })],
    [metric("negative")],
  );
  const report: RealWorldReport = {
    schemaVersion: "1.0",
    evaluator: {
      name: "patchproof-real-world-retrieval",
      benchmark: "test",
      repository: "https://example.test/repo.git",
      sourcePin: "a".repeat(40),
      license: "MIT",
      contextCharacterBudget: 100,
      contextTokenBudget: 25,
      maxTests: 1,
      graphMaxDepth: 4,
      timingMode: "deterministic",
      timingNote: "fixed clock",
      includedMethods: ["graph"],
      excludedMethods: [],
    },
    scenarioAnalysis: [{
      id: "positive",
      kind: "positive",
      base: "b".repeat(40),
      head: "c".repeat(40),
      checkout: ".runtime/checkouts/positive/base",
      corpusFileCount: 1,
      corpusCharacters: 10,
      graphNodeCount: 2,
      graphEdgeCount: 1,
      preparationMs: 0,
    }],
    methods: [method],
  };
  assert.equal(toJson(report), toJson(report));
  const markdown = realWorldToMarkdown(report);
  assert.equal(markdown, realWorldToMarkdown(report));
  assert.match(markdown, /Recall is intentionally not defined/);
  assert.doesNotMatch(
    JSON.stringify(report.methods[0]?.negative),
    /RecallAtBudget/,
  );
});
