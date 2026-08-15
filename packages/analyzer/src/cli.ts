#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { analyzeRepository, mapUnifiedDiffToSymbols } from "./index.js";

function usage(): never {
  process.stderr.write(
    "Usage:\n  patchproof-analyzer scan <repository> [revision]\n  patchproof-analyzer diff <repository> <diff-file> [revision]\n",
  );
  process.exit(2);
}

const [, , command, repositoryPath, argument, revisionArgument] = process.argv;
if (!command || !repositoryPath) usage();

if (command === "scan") {
  const graph = await analyzeRepository({
    repositoryPath,
    ...(argument === undefined ? {} : { revision: argument }),
  });
  process.stdout.write(`${JSON.stringify(graph, null, 2)}\n`);
} else if (command === "diff" && argument) {
  const [graph, unifiedDiff] = await Promise.all([
    analyzeRepository({
      repositoryPath,
      ...(revisionArgument === undefined ? {} : { revision: revisionArgument }),
    }),
    readFile(argument, "utf8"),
  ]);
  process.stdout.write(
    `${JSON.stringify(mapUnifiedDiffToSymbols(unifiedDiff, graph.nodes), null, 2)}\n`,
  );
} else {
  usage();
}
