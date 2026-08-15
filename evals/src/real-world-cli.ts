#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { realWorldToMarkdown, toJson } from "./report.js";
import { evaluateRealWorld } from "./real-world.js";

interface CliOptions {
  manifest: string;
  runtime: string;
  output: string;
  budget: number;
  tokenBudget: number;
  maxTests: number;
  timingMode: "deterministic" | "measured";
}

function positiveInteger(value: string | undefined, flag: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${flag} must be a positive integer`);
  }
  return parsed;
}

function parseArgs(args: string[]): CliOptions {
  const evalRoot = path.resolve(import.meta.dirname, "../..");
  const repositoryRoot = path.resolve(evalRoot, "..");
  const benchmarkRoot = path.join(repositoryRoot, "benchmarks/real-world");
  const options: CliOptions = {
    manifest: path.join(benchmarkRoot, "manifest.json"),
    runtime: path.join(benchmarkRoot, ".runtime"),
    output: path.join(evalRoot, "reports"),
    budget: 12000,
    tokenBudget: 3000,
    maxTests: 3,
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
      case "--manifest": options.manifest = path.resolve(value); break;
      case "--runtime": options.runtime = path.resolve(value); break;
      case "--output": options.output = path.resolve(value); break;
      case "--budget": options.budget = positiveInteger(value, flag); break;
      case "--token-budget":
        options.tokenBudget = positiveInteger(value, flag);
        break;
      case "--max-tests": options.maxTests = positiveInteger(value, flag); break;
      default: throw new Error(`unknown option: ${flag}`);
    }
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const report = await evaluateRealWorld({
    manifestPath: options.manifest,
    runtimeRoot: options.runtime,
    contextCharacterBudget: options.budget,
    contextTokenBudget: options.tokenBudget,
    maxTests: options.maxTests,
    graphMaxDepth: 4,
    timingMode: options.timingMode,
  });
  await mkdir(options.output, { recursive: true });
  await Promise.all([
    writeFile(
      path.join(options.output, "real-world-retrieval.json"),
      toJson(report),
    ),
    writeFile(
      path.join(options.output, "real-world-retrieval.md"),
      realWorldToMarkdown(report),
    ),
  ]);
  const graph = report.methods.find(({ method }) => method === "graph");
  process.stdout.write(
    `Evaluated ${report.scenarioAnalysis.length} real-world scenarios; ` +
    `graph positive file recall=${graph?.positive.affectedFileRecallAtBudget.toFixed(3)}, ` +
    `negative retrieval rate=${graph?.negative.anyRetrievalRate.toFixed(3)}\n`,
  );
}

await main();
