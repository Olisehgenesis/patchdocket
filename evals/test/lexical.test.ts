import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { indexFixture, loadScenarios } from "../src/corpus.js";
import { retrieveLexically } from "../src/lexical.js";

const fixtureRoot = path.resolve(
  import.meta.dirname,
  "../../../fixtures/checkout-webhook-service"
);

test("prioritizes changed files and respects the character budget", async () => {
  const [corpus, scenarios] = await Promise.all([
    indexFixture(fixtureRoot),
    loadScenarios(path.join(fixtureRoot, "scenarios/scenarios.json"))
  ]);
  const scenario = scenarios.find((item) => item.id === "pricing-rounding");
  if (!scenario) {
    throw new Error("missing pricing-rounding scenario");
  }
  const result = retrieveLexically(scenario, corpus, 2500, 2);
  assert.equal(result.context[0]?.path, "src/checkout/pricing.ts");
  assert.ok(result.characters <= 2500);
  assert.ok(result.tokens > 0);
  assert.ok(result.tests.length <= 2);
});

test("uses stable path ordering to break equal scores", () => {
  const scenario = {
    id: "tie",
    title: "tie",
    diff: "diff --git a/src/change.ts b/src/change.ts\n--- a/src/change.ts\n+++ b/src/change.ts\n+unrelated",
    groundTruth: {
      affectedFiles: [],
      affectedSymbols: [],
      owedTests: [],
      disconnectedFiles: ["src/z.ts"]
    }
  };
  const result = retrieveLexically(scenario, [
    { path: "src/z.ts", content: "unrelated", terms: ["unrelated"], symbols: [], isTest: false },
    { path: "src/a.ts", content: "unrelated", terms: ["unrelated"], symbols: [], isTest: false }
  ], 100, 1);
  assert.deepEqual(result.context.map((item) => item.path), ["src/a.ts", "src/z.ts"]);
});
