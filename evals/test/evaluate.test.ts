import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { indexFixture, loadScenarios } from "../src/corpus.js";
import { evaluate } from "../src/evaluate.js";
import { toJson, toMarkdown } from "../src/report.js";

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
