import type {
  AggregateMetrics,
  EvaluationOptions,
  EvaluationReport,
  IndexedFile,
  PatchScenario,
  ScenarioMetrics
} from "./types.js";
import { retrieveLexically } from "./lexical.js";

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 1 : numerator / denominator;
}

function round(value: number): number {
  return Number(value.toFixed(6));
}

function intersectionSize(left: Iterable<string>, right: Iterable<string>): number {
  const rightSet = new Set(right);
  return [...left].filter((value) => rightSet.has(value)).length;
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function evaluateScenario(
  scenario: PatchScenario,
  corpus: IndexedFile[],
  options: EvaluationOptions
): ScenarioMetrics {
  const now = options.now ?? (() => performance.now());
  const startedAt = now();
  const retrieval = retrieveLexically(
    scenario,
    corpus,
    options.contextCharacterBudget,
    options.maxTests
  );
  const latencyMs = Math.max(0, now() - startedAt);
  const retrievedFiles = retrieval.context.map((item) => item.path);
  const retrievedSymbols = retrieval.context.flatMap((item) => item.symbols);
  const retrievedTests = retrieval.tests.map((item) => item.path);
  const fileHits = intersectionSize(retrievedFiles, scenario.groundTruth.affectedFiles);
  const symbolHits = intersectionSize(retrievedSymbols, scenario.groundTruth.affectedSymbols);
  const testHits = intersectionSize(retrievedTests, scenario.groundTruth.owedTests);
  const negativeHits = intersectionSize(
    [...retrievedFiles, ...retrievedTests],
    scenario.groundTruth.disconnectedFiles
  );
  const expectedContextCount =
    scenario.groundTruth.affectedFiles.length + scenario.groundTruth.affectedSymbols.length;

  return {
    id: scenario.id,
    title: scenario.title,
    affectedContextRecallAtBudget: round(ratio(fileHits + symbolHits, expectedContextCount)),
    affectedFileRecallAtBudget: round(ratio(fileHits, scenario.groundTruth.affectedFiles.length)),
    affectedSymbolRecallAtBudget: round(ratio(symbolHits, scenario.groundTruth.affectedSymbols.length)),
    owedTestPrecision: round(ratio(testHits, retrievedTests.length)),
    owedTestRecall: round(ratio(testHits, scenario.groundTruth.owedTests.length)),
    disconnectedHitRate: round(ratio(negativeHits, scenario.groundTruth.disconnectedFiles.length)),
    retrievedContextFiles: retrievedFiles,
    retrievedTests,
    characters: retrieval.characters,
    tokens: retrieval.tokens,
    latencyMs: round(latencyMs),
    pathValidity: {
      status: "unavailable",
      claimedPaths: 0,
      validPaths: 0,
      invalidPaths: 0,
      reason: "The lexical baseline does not claim graph evidence paths."
    }
  };
}

function aggregate(scenarios: ScenarioMetrics[]): AggregateMetrics {
  return {
    scenarioCount: scenarios.length,
    affectedContextRecallAtBudget: round(mean(scenarios.map((item) => item.affectedContextRecallAtBudget))),
    affectedFileRecallAtBudget: round(mean(scenarios.map((item) => item.affectedFileRecallAtBudget))),
    affectedSymbolRecallAtBudget: round(mean(scenarios.map((item) => item.affectedSymbolRecallAtBudget))),
    owedTestPrecision: round(mean(scenarios.map((item) => item.owedTestPrecision))),
    owedTestRecall: round(mean(scenarios.map((item) => item.owedTestRecall))),
    disconnectedHitRate: round(mean(scenarios.map((item) => item.disconnectedHitRate))),
    characters: scenarios.reduce((sum, item) => sum + item.characters, 0),
    tokens: scenarios.reduce((sum, item) => sum + item.tokens, 0),
    latencyMs: round(scenarios.reduce((sum, item) => sum + item.latencyMs, 0))
  };
}

export function evaluate(
  scenarios: PatchScenario[],
  corpus: IndexedFile[],
  options: EvaluationOptions
): EvaluationReport {
  const results = scenarios
    .slice()
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((scenario) => evaluateScenario(scenario, corpus, options));
  return {
    schemaVersion: "1.0",
    evaluator: {
      name: "lexical-baseline",
      contextCharacterBudget: options.contextCharacterBudget,
      maxTests: options.maxTests
    },
    aggregate: aggregate(results),
    scenarios: results
  };
}
