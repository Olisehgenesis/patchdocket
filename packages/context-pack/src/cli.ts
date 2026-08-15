#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import type { PatchAnalysis } from "@patchproof/shared";
import {
  buildContextPack,
  renderContextPackJson,
  renderContextPackMarkdown,
} from "./index.js";

interface CliOptions {
  analysisPath: string;
  repositoryPath: string;
  format: "json" | "markdown";
  outputPath?: string;
  maxCharacters?: number;
  maxTokens?: number;
}

function usage(message?: string): never {
  if (message !== undefined) process.stderr.write(`${message}\n\n`);
  process.stderr.write(
    [
      "Usage:",
      "  patchproof-context-pack <analysis.json|-> <repository> [options]",
      "",
      "Options:",
      "  --format <json|markdown>   Output format (default: json)",
      "  --output <path>            Write output to a file instead of stdout",
      "  --max-characters <count>   Maximum snippet characters (default: 16000)",
      "  --max-tokens <count>       Maximum estimated snippet tokens (default: 4000)",
      "  --help                      Show this help",
      "",
    ].join("\n"),
  );
  process.exit(message === undefined ? 0 : 2);
}

function integerOption(value: string | undefined, option: string): number {
  if (value === undefined || !/^\d+$/u.test(value)) {
    usage(`${option} requires a non-negative integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) usage(`${option} is too large`);
  return parsed;
}

function parseArguments(argumentsValue: string[]): CliOptions {
  if (argumentsValue.includes("--help")) usage();
  const positionals: string[] = [];
  let format: "json" | "markdown" = "json";
  let outputPath: string | undefined;
  let maxCharacters: number | undefined;
  let maxTokens: number | undefined;

  for (let index = 0; index < argumentsValue.length; index++) {
    const argument = argumentsValue[index];
    if (argument === undefined) continue;
    if (!argument.startsWith("--")) {
      positionals.push(argument);
      continue;
    }
    const value = argumentsValue[++index];
    if (argument === "--format") {
      if (value !== "json" && value !== "markdown") {
        usage("--format must be json or markdown");
      }
      format = value;
    } else if (argument === "--output") {
      if (value === undefined) usage("--output requires a path");
      outputPath = value;
    } else if (argument === "--max-characters") {
      maxCharacters = integerOption(value, argument);
    } else if (argument === "--max-tokens") {
      maxTokens = integerOption(value, argument);
    } else {
      usage(`Unknown option: ${argument}`);
    }
  }

  const [analysisPath, repositoryPath, extra] = positionals;
  if (analysisPath === undefined || repositoryPath === undefined || extra !== undefined) {
    usage("Expected an analysis JSON path and repository path");
  }
  return {
    analysisPath,
    repositoryPath,
    format,
    ...(outputPath === undefined ? {} : { outputPath }),
    ...(maxCharacters === undefined ? {} : { maxCharacters }),
    ...(maxTokens === undefined ? {} : { maxTokens }),
  };
}

async function readStandardInput(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseAnalysis(source: string): PatchAnalysis {
  const value: unknown = JSON.parse(source);
  if (
    typeof value !== "object" ||
    value === null ||
    !("analysisId" in value) ||
    !("changedSymbols" in value) ||
    !("context" in value) ||
    !("tests" in value) ||
    !("unsupportedChanges" in value)
  ) {
    throw new Error("Input is not a PatchAnalysis object");
  }
  return value as PatchAnalysis;
}

async function main(): Promise<void> {
  const options = parseArguments(process.argv.slice(2));
  const analysisSource =
    options.analysisPath === "-"
      ? await readStandardInput()
      : await readFile(options.analysisPath, "utf8");
  const pack = await buildContextPack(parseAnalysis(analysisSource), {
    repositoryPath: options.repositoryPath,
    ...(options.maxCharacters === undefined
      ? {}
      : { maxCharacters: options.maxCharacters }),
    ...(options.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }),
  });
  const output =
    options.format === "markdown"
      ? renderContextPackMarkdown(pack)
      : renderContextPackJson(pack);
  if (options.outputPath === undefined) {
    process.stdout.write(output);
  } else {
    await writeFile(options.outputPath, output, "utf8");
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`patchproof-context-pack: ${message}\n`);
  process.exitCode = 1;
});
