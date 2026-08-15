#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { indexFixture, loadScenarios } from "./corpus.js";
import { analyzeComparisonInput } from "./evaluate.js";
import { DEFAULT_PARETO_BUDGET_POINTS, evaluateParetoSweep } from "./pareto.js";
import { paretoToMarkdown, toJson } from "./report.js";
import type { BudgetPoint } from "./types.js";

interface CliOptions {
  fixture: string;
  scenarios: string;
  output: string;
  maxTests: number;
  budgetPoints: BudgetPoint[];
  timingMode: "deterministic" | "measured";
}

function parsePositiveInteger(value: string | undefined, flag: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${flag} must be a positive integer`);
  }
  return parsed;
}

function parseBudgetPoints(value: string): BudgetPoint[] {
  return value.split(",").map((entry) => {
    const [characters, tokens] = entry.split("/");
    return {
      contextCharacterBudget: parsePositiveInteger(characters, "--budget-points"),
      contextTokenBudget: parsePositiveInteger(tokens, "--budget-points"),
    };
  });
}

function parseArgs(args: string[]): CliOptions {
  const evaluationRoot = path.resolve(import.meta.dirname, "../..");
  const defaults = path.resolve(evaluationRoot, "../fixtures/checkout-webhook-service");
  const options: CliOptions = {
    fixture: defaults,
    scenarios: path.join(defaults, "scenarios/scenarios.json"),
    output: path.join(evaluationRoot, "reports"),
    maxTests: 3,
    budgetPoints: DEFAULT_PARETO_BUDGET_POINTS,
    timingMode: "deterministic",
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--measure") {
      options.timingMode = "measured";
      continue;
    }
    const value = args[++index];
    if (!value) {
      throw new Error(`missing value for ${flag}`);
    }
    switch (flag) {
      case "--fixture": options.fixture = path.resolve(value); break;
      case "--scenarios": options.scenarios = path.resolve(value); break;
      case "--output": options.output = path.resolve(value); break;
      case "--max-tests": options.maxTests = parsePositiveInteger(value, flag); break;
      case "--budget-points": options.budgetPoints = parseBudgetPoints(value); break;
      default: throw new Error(`unknown option: ${flag}`);
    }
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const [corpus, scenarios] = await Promise.all([
    indexFixture(options.fixture),
    loadScenarios(options.scenarios),
  ]);
  const input = await analyzeComparisonInput(
    options.fixture,
    scenarios,
    corpus,
    "checkout-webhook-fixture",
  );
  const report = await evaluateParetoSweep(input, {
    maxTests: options.maxTests,
    budgetPoints: options.budgetPoints,
    timingMode: options.timingMode,
  });
  await mkdir(options.output, { recursive: true });
  await Promise.all([
    writeFile(path.join(options.output, "pareto-comparison.json"), toJson(report)),
    writeFile(path.join(options.output, "pareto-comparison.md"), paretoToMarkdown(report)),
  ]);
  const graphCurve = report.points.map((point) => {
    const graph = point.methods.find((method) => method.method === "graph");
    return `${point.budget.contextCharacterBudget}c=${graph?.aggregate.affectedFileRecallAtBudget.toFixed(3)}`;
  });
  process.stdout.write(
    `Evaluated ${scenarios.length} scenarios across ${report.points.length} budget points; ` +
    `graph file recall by budget: ${graphCurve.join(", ")}\n`,
  );
}

await main();
