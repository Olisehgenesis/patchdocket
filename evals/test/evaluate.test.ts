import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { indexFixture, loadScenarios } from "../src/corpus.js";
import { analyzeComparisonInput, evaluate, evaluateComparison } from "../src/evaluate.js";
import { retrieveHybrid } from "../src/graph.js";
import { comparisonToMarkdown, toJson, toMarkdown } from "../src/report.js";

const fixtureRoot = path.resolve(
  import.meta.dirname,
  "../../../fixtures/checkout-webhook-service"
);

test("scores all scenarios with deterministic serializers", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json"))
  ]);
  let time = 100;
  const report = evaluate(scenarios, corpus, {
    contextCharacterBudget: 12000,
    maxTests: 3,
    now: () => ++time
  });
  assert.equal(report.aggregate.scenarioCount, 12);
  assert.equal(report.aggregate.latencyMs, 12);
  assert.ok(report.aggregate.affectedContextRecallAtBudget >= 0);
  assert.ok(report.aggregate.affectedContextRecallAtBudget <= 1);
  assert.ok(report.aggregate.owedTestPrecision >= 0);
  assert.ok(report.aggregate.owedTestRecall <= 1);
  assert.equal(report.scenarios[0]?.pathValidity.status, "unavailable");
  assert.equal(toJson(report), toJson(report));
  assert.equal(toMarkdown(report), toMarkdown(report));
  assert.match(toMarkdown(report), /Affected-context recall@budget/);
  assert.match(toJson(report), /"schemaVersion": "1.0"/);
});

test("keeps scenario and retrieval ordering stable", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json"))
  ]);
  const options = {
    contextCharacterBudget: 4000,
    maxTests: 2,
    now: () => 0
  };
  assert.deepEqual(evaluate(scenarios, corpus, options), evaluate(
    scenarios.slice().reverse(),
    corpus.slice().reverse(),
    options
  ));
});

test("proves analyzer-backed graph traversal and exposes unsupported diffs", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json"))
  ]);
  const input = await analyzeComparisonInput(fixtureRoot, scenarios, corpus, "test-revision");
  let time = 0;
  const report = await evaluateComparison(input, {
    contextCharacterBudget: 4000,
    contextTokenBudget: 1000,
    maxTests: 3,
    graphMaxDepth: 4,
    now: () => ++time
  });
  assert.equal(report.evaluator.graphNodeCount, input.graph.nodes.length);
  assert.ok(report.evaluator.graphNodeCount > corpus.length);
  assert.ok(report.evaluator.graphEdgeCount > 0);
  assert.deepEqual(report.methods.map((method) => method.method), [
    "lexical-bm25",
    "direct-reference",
    "graph",
    "hybrid",
    "graph-no-test-edges"
  ]);
  const graph = report.methods.find((method) => method.method === "graph");
  const direct = report.methods.find((method) => method.method === "direct-reference");
  const hybrid = report.methods.find((method) => method.method === "hybrid");
  const ablation = report.methods.find((method) => method.method === "graph-no-test-edges");
  assert.ok(graph);
  assert.ok(direct);
  assert.ok(hybrid);
  assert.ok(ablation);
  assert.ok(graph.scenarios.filter((scenario) => scenario.graphExecuted).length >= 11);
  const unsupported = graph.scenarios.find((scenario) => !scenario.graphExecuted);
  assert.equal(unsupported?.id, "coupon-percentage");
  assert.equal(unsupported.changedSymbolCount, 0);
  assert.ok(unsupported.unsupportedChangeCount > 0);
  assert.ok(graph.aggregate.pathValidity.claimedPaths > 0);
  assert.equal(graph.aggregate.pathValidity.invalidPaths, 0);
  assert.ok(graph.aggregate.pathValidity.validPaths > direct.aggregate.pathValidity.validPaths);
  assert.equal(ablation.aggregate.owedTestRecall, 0);
  assert.ok(graph.aggregate.owedTestRecall > ablation.aggregate.owedTestRecall);
  assert.ok(hybrid.aggregate.affectedContextRecallAtBudget >= graph.aggregate.affectedContextRecallAtBudget);
  assert.equal(hybrid.aggregate.disconnectedHitRate, 0);
  assert.ok(hybrid.aggregate.owedTestPrecision >= graph.aggregate.owedTestPrecision);
  assert.ok(hybrid.aggregate.owedTestRecall >= graph.aggregate.owedTestRecall);
  assert.equal(hybrid.aggregate.pathValidity.validPaths, graph.aggregate.pathValidity.validPaths);
  assert.equal(hybrid.aggregate.pathValidity.invalidPaths, 0);
  const hybridUnsupported = hybrid.scenarios.find((scenario) => scenario.id === "coupon-percentage");
  assert.equal(hybridUnsupported?.graphExecuted, false);
  assert.equal(hybridUnsupported?.changedSymbolCount, 0);
  assert.ok((hybridUnsupported?.unsupportedChangeCount ?? 0) > 0);
  assert.ok(report.methods.every((method) =>
    method.scenarios.every((scenario) =>
      scenario.characters <= 4000 && scenario.tokens <= 1000)));
  assert.match(comparisonToMarkdown(report), /Metrics are reported without asserting/);
  assert.equal(toJson(report), toJson(report));
});

test("comparison is deterministic under reordered inputs with an injected clock", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json"))
  ]);
  const input = await analyzeComparisonInput(fixtureRoot, scenarios, corpus, "stable");
  const options = {
    contextCharacterBudget: 3000,
    contextTokenBudget: 750,
    maxTests: 2,
    graphMaxDepth: 4,
    now: () => 0
  };
  const first = await evaluateComparison(input, options);
  const second = await evaluateComparison({
    ...input,
    scenarios: scenarios.slice().reverse(),
    corpus: corpus.slice().reverse()
  }, options);
  assert.deepEqual(first, second);
});

test("hybrid does not invent code context for non-source patches", async () => {
  const corpus = await indexFixture(fixtureRoot);
  const scenario = {
    id: "documentation-only",
    title: "Documentation-only change",
    diff: [
      "--- a/docs/guide.mdx",
      "+++ b/docs/guide.mdx",
      "@@ -1 +1 @@",
      "-Checkout guide",
      "+Updated checkout payment guide",
    ].join("\n"),
    groundTruth: {
      affectedFiles: [],
      affectedSymbols: [],
      owedTests: [],
      disconnectedFiles: ["src/payment/client.ts"],
    },
  };
  const input = await analyzeComparisonInput(fixtureRoot, [scenario], corpus, "docs-only");
  const result = await retrieveHybrid(scenario, corpus, input.graph, {
    contextCharacterBudget: 2000,
    contextTokenBudget: 500,
    maxTests: 3,
    maxDepth: 4,
  });

  assert.deepEqual(result.context, []);
  assert.deepEqual(result.tests, []);
  assert.equal(result.graphExecuted, false);
});
