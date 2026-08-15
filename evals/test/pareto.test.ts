import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { indexFixture, loadScenarios } from "../src/corpus.js";
import { analyzeComparisonInput } from "../src/evaluate.js";
import { DEFAULT_PARETO_BUDGET_POINTS, evaluateParetoSweep } from "../src/pareto.js";
import { paretoToMarkdown, toJson } from "../src/report.js";

const fixtureRoot = path.resolve(
  import.meta.dirname,
  "../../../fixtures/checkout-webhook-service",
);

const METHOD_ORDER = [
  "lexical-bm25",
  "direct-reference",
  "graph",
  "hybrid",
  "graph-no-test-edges",
];

test("declares at least four ascending default budget points", () => {
  assert.ok(DEFAULT_PARETO_BUDGET_POINTS.length >= 4);
  assert.deepEqual(DEFAULT_PARETO_BUDGET_POINTS, [
    { contextCharacterBudget: 1000, contextTokenBudget: 250 },
    { contextCharacterBudget: 2000, contextTokenBudget: 500 },
    { contextCharacterBudget: 4000, contextTokenBudget: 1000 },
    { contextCharacterBudget: 8000, contextTokenBudget: 2000 },
  ]);
  let previousCharacters = 0;
  let previousTokens = 0;
  for (const point of DEFAULT_PARETO_BUDGET_POINTS) {
    assert.ok(point.contextCharacterBudget > previousCharacters);
    assert.ok(point.contextTokenBudget > previousTokens);
    previousCharacters = point.contextCharacterBudget;
    previousTokens = point.contextTokenBudget;
  }
});

test("rejects fewer than four budget points", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json")),
  ]);
  const input = await analyzeComparisonInput(fixtureRoot, scenarios, corpus, "test-revision");
  await assert.rejects(
    () => evaluateParetoSweep(input, {
      maxTests: 3,
      budgetPoints: [
        { contextCharacterBudget: 1000, contextTokenBudget: 250 },
        { contextCharacterBudget: 2000, contextTokenBudget: 500 },
      ],
    }),
    /at least four budget points/,
  );
});

test("rejects budget points that are not strictly increasing", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json")),
  ]);
  const input = await analyzeComparisonInput(fixtureRoot, scenarios, corpus, "test-revision");
  await assert.rejects(
    () => evaluateParetoSweep(input, {
      maxTests: 3,
      budgetPoints: [
        { contextCharacterBudget: 1000, contextTokenBudget: 250 },
        { contextCharacterBudget: 1000, contextTokenBudget: 500 },
        { contextCharacterBudget: 4000, contextTokenBudget: 1000 },
        { contextCharacterBudget: 8000, contextTokenBudget: 2000 },
      ],
    }),
    /strictly increasing/,
  );
});

test("sweeps identical max-test and graph-depth constraints across every budget point", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json")),
  ]);
  const input = await analyzeComparisonInput(fixtureRoot, scenarios, corpus, "test-revision");
  const report = await evaluateParetoSweep(input, { maxTests: 3, graphMaxDepth: 4 });

  assert.equal(report.points.length, DEFAULT_PARETO_BUDGET_POINTS.length);
  assert.equal(report.evaluator.maxTests, 3);
  assert.equal(report.evaluator.graphMaxDepth, 4);
  assert.deepEqual(report.evaluator.methodOrder, METHOD_ORDER);
  assert.deepEqual(report.evaluator.budgetPoints, DEFAULT_PARETO_BUDGET_POINTS);

  for (const point of report.points) {
    // Method ordering identical at every budget point.
    assert.deepEqual(point.methods.map((method) => method.method), METHOD_ORDER);
    for (const method of point.methods) {
      assert.equal(method.aggregate.scenarioCount, scenarios.length);
      // Equal-budget enforcement: no scenario may exceed the point's character/token cap
      // for any method, matching the shared-budget contract used by the single-budget
      // comparison.
      for (const scenario of method.scenarios) {
        assert.ok(
          scenario.characters <= point.budget.contextCharacterBudget,
          `${method.method}@${point.budget.contextCharacterBudget}c: ${scenario.id} used ${scenario.characters} characters`,
        );
        assert.ok(
          scenario.tokens <= point.budget.contextTokenBudget,
          `${method.method}@${point.budget.contextTokenBudget}t: ${scenario.id} used ${scenario.tokens} tokens`,
        );
        assert.equal(scenario.unsupportedChangeCount >= 0, true);
      }
    }
  }
});

test("increasing budget never shrinks graph file recall on this fixture", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json")),
  ]);
  const input = await analyzeComparisonInput(fixtureRoot, scenarios, corpus, "test-revision");
  const report = await evaluateParetoSweep(input, { maxTests: 3 });
  const graphRecalls = report.points.map((point) =>
    point.methods.find((method) => method.method === "graph")?.aggregate.affectedFileRecallAtBudget ?? -1
  );
  for (let index = 1; index < graphRecalls.length; index += 1) {
    assert.ok(
      graphRecalls[index]! >= graphRecalls[index - 1]!,
      `expected non-decreasing graph recall, got ${graphRecalls}`,
    );
  }
});

test("committed (deterministic) reports are byte-deterministic and clock-independent", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json")),
  ]);
  const input = await analyzeComparisonInput(fixtureRoot, scenarios, corpus, "stable-revision");
  const first = await evaluateParetoSweep(input, { maxTests: 2 });
  const second = await evaluateParetoSweep({
    ...input,
    scenarios: scenarios.slice().reverse(),
    corpus: corpus.slice().reverse(),
  }, { maxTests: 2 });

  assert.deepEqual(first, second);
  assert.equal(toJson(first), toJson(second));
  assert.equal(paretoToMarkdown(first), paretoToMarkdown(second));
  assert.equal(first.evaluator.timingMode, "deterministic");
  for (const point of first.points) {
    for (const method of point.methods) {
      assert.equal(method.aggregate.latencyMs, 0);
    }
  }
  assert.doesNotMatch(paretoToMarkdown(first), /Latency ms/);
});

test("measured timing mode is opt-in and reports latency", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json")),
  ]);
  const input = await analyzeComparisonInput(fixtureRoot, scenarios, corpus, "measured-revision");
  const report = await evaluateParetoSweep(input, {
    maxTests: 2,
    budgetPoints: DEFAULT_PARETO_BUDGET_POINTS,
    timingMode: "measured",
  });
  assert.equal(report.evaluator.timingMode, "measured");
  assert.match(paretoToMarkdown(report), /Latency ms/);
});

test("does not regress hybrid's non-source negative-control behavior at any budget point", async () => {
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
  const report = await evaluateParetoSweep(input, { maxTests: 3 });

  for (const point of report.points) {
    const hybrid = point.methods.find((method) => method.method === "hybrid");
    assert.ok(hybrid);
    const [metric] = hybrid.scenarios;
    assert.ok(metric);
    assert.deepEqual(metric.retrievedContextFiles, []);
    assert.deepEqual(metric.retrievedTests, []);
    assert.equal(metric.graphExecuted, false);
    assert.equal(metric.disconnectedHitRate, 0);
  }
});
