import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { extractSymbols, indexFixture, loadScenarios, tokenize } from "../src/corpus.js";

const fixtureRoot = path.resolve(
  import.meta.dirname,
  "../../../fixtures/checkout-webhook-service"
);
const scenarioPath = path.join(fixtureRoot, "scenarios/scenarios.json");

test("tokenizes camel case and normalizes terms", () => {
  assert.deepEqual(tokenize("CheckoutService.createPayment API"), [
    "checkout",
    "service",
    "create",
    "payment",
    "api"
  ]);
});

test("extracts top-level and class-qualified symbols", () => {
  assert.deepEqual(
    extractSymbols("export class Cart {\n  async submit(): Promise<void> {}\n}\nexport function total() {}"),
    ["Cart", "Cart.submit", "total"]
  );
});

test("loads a complete, path-valid scenario corpus", async () => {
  const [scenarios, corpus] = await Promise.all([
    loadScenarios(scenarioPath),
    indexFixture(fixtureRoot)
  ]);
  assert.equal(scenarios.length, 12);
  assert.ok(corpus.length >= 15);
  const declaredSymbols = new Set(corpus.flatMap((file) => file.symbols));
  for (const scenario of scenarios) {
    assert.match(scenario.diff, /^diff --git /);
    assert.ok(scenario.groundTruth.disconnectedFiles.length > 0);
    const paths = [
      ...scenario.groundTruth.affectedFiles,
      ...scenario.groundTruth.owedTests,
      ...scenario.groundTruth.disconnectedFiles
    ];
    await Promise.all(paths.map((item) => access(path.join(fixtureRoot, item))));
    for (const symbol of scenario.groundTruth.affectedSymbols) {
      assert.ok(declaredSymbols.has(symbol), `${scenario.id} references undeclared symbol ${symbol}`);
    }
  }
});
