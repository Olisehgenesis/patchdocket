import path from "node:path";
import { tokenize } from "./corpus.js";
import type { IndexedFile, PatchScenario, RetrievalItem, RetrievalResult } from "./types.js";

const DIFF_NOISE = new Set([
  "diff", "git", "index", "return", "const", "export", "import", "from",
  "this", "string", "number", "true", "false", "null", "undefined"
]);

function queryTerms(diff: string): string[] {
  return tokenize(diff)
    .filter((term) => !DIFF_NOISE.has(term))
    .filter((term) => !/^[0-9]+$/.test(term));
}

function changedPaths(diff: string): Set<string> {
  const result = new Set<string>();
  for (const match of diff.matchAll(/^\+\+\+ b\/(.+)$/gm)) {
    const changedPath = match[1];
    if (changedPath) {
      result.add(changedPath);
    }
  }
  return result;
}

function rank(files: IndexedFile[], terms: string[], changed: Set<string>): RetrievalItem[] {
  const queryFrequency = new Map<string, number>();
  for (const term of terms) {
    queryFrequency.set(term, (queryFrequency.get(term) ?? 0) + 1);
  }
  const documentFrequency = new Map<string, number>();
  for (const file of files) {
    for (const term of new Set(file.terms)) {
      if (queryFrequency.has(term)) {
        documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
      }
    }
  }

  return files.map((file) => {
    const frequencies = new Map<string, number>();
    for (const term of file.terms) {
      frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    }
    let score = changed.has(file.path) ? 1000 : 0;
    for (const [term, queryCount] of queryFrequency) {
      const tf = Math.min(frequencies.get(term) ?? 0, 4);
      const idf = Math.log((files.length + 1) / ((documentFrequency.get(term) ?? 0) + 1)) + 1;
      score += tf * idf * Math.min(queryCount, 3);
      if (path.basename(file.path).toLowerCase().includes(term)) {
        score += 3;
      }
    }
    return {
      path: file.path,
      score: Number(score.toFixed(6)),
      characters: file.content.length,
      tokens: tokenize(file.content).length,
      symbols: file.symbols
    };
  }).sort((left, right) => right.score - left.score || left.path.localeCompare(right.path));
}

export function retrieveLexically(
  scenario: PatchScenario,
  corpus: IndexedFile[],
  contextCharacterBudget: number,
  maxTests: number,
  contextTokenBudget = Number.POSITIVE_INFINITY
): RetrievalResult {
  const terms = queryTerms(scenario.diff);
  const changed = changedPaths(scenario.diff);
  const sourceFiles = corpus.filter((file) => !file.isTest);
  const testFiles = corpus.filter((file) => file.isTest);
  const rankedContext = rank(sourceFiles, terms, changed);
  const context: RetrievalItem[] = [];
  let characters = 0;
  let tokens = 0;
  for (const item of rankedContext) {
    if (
      item.score <= 0 ||
      characters + item.characters > contextCharacterBudget ||
      tokens + item.tokens > contextTokenBudget
    ) {
      continue;
    }
    context.push(item);
    characters += item.characters;
    tokens += item.tokens;
  }

  const expandedTerms = [
    ...terms,
    ...context.flatMap((item) => [
      ...tokenize(item.path),
      ...item.symbols.flatMap((symbol) => tokenize(symbol))
    ])
  ];
  const tests = rank(testFiles, expandedTerms, changed)
    .filter((item) => item.score > 0)
    .slice(0, maxTests);
  return { context, tests, characters, tokens };
}
