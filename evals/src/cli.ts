#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { indexFixture, loadScenarios } from "./corpus.js";
import { evaluate } from "./evaluate.js";
import { toJson, toMarkdown } from "./report.js";

interface CliOptions {
  fixture: string;
  scenarios: string;
  output: string;
  budget: number;
  maxTests: number;
}

function parsePositiveInteger(value: string | undefined, flag: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${flag} must be a positive integer`);
  }
  return parsed;
}

function parseArgs(args: string[]): CliOptions {
  const evaluationRoot = path.resolve(import.meta.dirname, "../..");
  const defaults = path.resolve(evaluationRoot, "../fixtures/checkout-webhook-service");
  const options: CliOptions = {
    fixture: defaults,
    scenarios: path.join(defaults, "scenarios/scenarios.json"),
    output: path.join(evaluationRoot, "reports"),
    budget: 2000,
    maxTests: 3
  };
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!value) {
      throw new Error(`missing value for ${flag}`);
    }
    switch (flag) {
      case "--fixture": options.fixture = path.resolve(value); break;
      case "--scenarios": options.scenarios = path.resolve(value); break;
      case "--output": options.output = path.resolve(value); break;
      case "--budget": options.budget = parsePositiveInteger(value, flag); break;
      case "--max-tests": options.maxTests = parsePositiveInteger(value, flag); break;
      default: throw new Error(`unknown option: ${flag}`);
    }
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const [corpus, scenarios] = await Promise.all([
    indexFixture(options.fixture),
    loadScenarios(options.scenarios)
  ]);
  const report = evaluate(scenarios, corpus, {
    contextCharacterBudget: options.budget,
    maxTests: options.maxTests
  });
  await mkdir(options.output, { recursive: true });
  await Promise.all([
    writeFile(path.join(options.output, "lexical-baseline.json"), toJson(report)),
    writeFile(path.join(options.output, "lexical-baseline.md"), toMarkdown(report))
  ]);
  process.stdout.write(
    `Evaluated ${report.aggregate.scenarioCount} scenarios; ` +
    `context recall=${report.aggregate.affectedContextRecallAtBudget.toFixed(3)}, ` +
    `test recall=${report.aggregate.owedTestRecall.toFixed(3)}\n`
  );
}

await main();
