import { mapUnifiedDiffToSymbols } from "@patchproof/analyzer";
import { InMemoryGraphStore } from "@patchproof/hydradb";
import type {
  ContextObligation,
  EvidencePath,
  GraphEdge,
  GraphNode,
  RepositoryGraph,
  TestObligation,
} from "@patchproof/shared";
import { tokenize } from "./corpus.js";
import { retrieveLexically } from "./lexical.js";
import type {
  IndexedFile,
  PatchScenario,
  RetrievalItem,
  RetrievalResult,
} from "./types.js";

interface GraphRetrievalOptions {
  contextCharacterBudget: number;
  contextTokenBudget: number;
  maxTests: number;
  maxDepth: number;
}

function retrievalItem(
  file: IndexedFile,
  score: number,
): RetrievalItem {
  return {
    path: file.path,
    score,
    characters: file.content.length,
    tokens: tokenize(file.content).length,
    symbols: file.symbols,
  };
}

function selectContext(
  rankedPaths: Array<{ path: string; score: number }>,
  corpus: IndexedFile[],
  options: GraphRetrievalOptions,
): Pick<RetrievalResult, "context" | "characters" | "tokens"> {
  const files = new Map(corpus.filter((file) => !file.isTest).map((file) => [file.path, file]));
  const context: RetrievalItem[] = [];
  const seen = new Set<string>();
  let characters = 0;
  let tokens = 0;
  for (const candidate of rankedPaths) {
    const file = files.get(candidate.path);
    if (!file || seen.has(file.path)) continue;
    const item = retrievalItem(file, candidate.score);
    if (
      characters + item.characters > options.contextCharacterBudget ||
      tokens + item.tokens > options.contextTokenBudget
    ) {
      continue;
    }
    seen.add(file.path);
    context.push(item);
    characters += item.characters;
    tokens += item.tokens;
  }
  return { context, characters, tokens };
}

function changedFilePaths(diff: string): string[] {
  return [...diff.matchAll(/^\+\+\+ b\/(.+)$/gm)]
    .flatMap((match) => match[1] ? [match[1]] : [])
    .sort();
}

function changesAnalyzableSource(diff: string): boolean {
  return changedFilePaths(diff).some((filePath) => /\.tsx?$/.test(filePath));
}

function obligationPath(node: GraphNode): string | undefined {
  return node.location?.path;
}

function rankContext(
  changedPaths: string[],
  obligations: ContextObligation[],
): Array<{ path: string; score: number }> {
  return [
    ...changedPaths.map((path) => ({ path, score: 2 })),
    ...obligations.flatMap((obligation) => {
      const path = obligationPath(obligation.node);
      return path ? [{ path, score: obligation.score }] : [];
    }),
  ].sort((left, right) => right.score - left.score || left.path.localeCompare(right.path));
}

function rankTests(
  obligations: TestObligation[],
  corpus: IndexedFile[],
  maxTests: number,
): RetrievalItem[] {
  const files = new Map(corpus.filter((file) => file.isTest).map((file) => [file.path, file]));
  const best = new Map<string, number>();
  for (const obligation of obligations) {
    const path = obligation.test.location?.path;
    if (path) best.set(path, Math.max(best.get(path) ?? -1, obligation.path.score));
  }
  return [...best]
    .sort(([leftPath, leftScore], [rightPath, rightScore]) =>
      rightScore - leftScore || leftPath.localeCompare(rightPath))
    .flatMap(([path, score]) => {
      const file = files.get(path);
      return file ? [retrievalItem(file, score)] : [];
    })
    .slice(0, maxTests);
}

export function ablateTestEdges(graph: RepositoryGraph): RepositoryGraph {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const edges = graph.edges.filter((edge) => {
    const source = nodes.get(edge.from);
    return source?.kind !== "test";
  });
  return {
    ...graph,
    nodes: graph.nodes,
    edges,
  };
}

export async function retrieveFromGraph(
  scenario: PatchScenario,
  corpus: IndexedFile[],
  graph: RepositoryGraph,
  options: GraphRetrievalOptions,
): Promise<RetrievalResult> {
  const store = new InMemoryGraphStore();
  await store.ingest(graph);
  const mapping = mapUnifiedDiffToSymbols(scenario.diff, graph.nodes);
  const query = {
    repositoryId: graph.repositoryId,
    changedSymbolIds: mapping.changedSymbols.map((symbol) => symbol.symbolId),
    maxDepth: options.maxDepth,
    limit: 200,
  };
  const [contextObligations, testObligations, evidencePaths] = await Promise.all([
    store.contextObligations(query),
    store.testObligations(query),
    store.evidencePaths(query),
  ]);
  await store.close();
  const selected = selectContext(
    rankContext(changedFilePaths(scenario.diff), contextObligations),
    corpus,
    options,
  );
  return {
    ...selected,
    tests: rankTests(testObligations, corpus, options.maxTests),
    evidencePaths,
    graphExecuted: evidencePaths.length > 0,
    changedSymbolCount: mapping.changedSymbols.length,
    unsupportedChangeCount: mapping.unsupportedChanges.length,
  };
}

export async function retrieveHybrid(
  scenario: PatchScenario,
  corpus: IndexedFile[],
  graph: RepositoryGraph,
  options: GraphRetrievalOptions,
): Promise<RetrievalResult> {
  const unbounded = {
    ...options,
    contextCharacterBudget: Number.MAX_SAFE_INTEGER,
    contextTokenBudget: Number.MAX_SAFE_INTEGER,
  };
  const graphResult = await retrieveFromGraph(scenario, corpus, graph, unbounded);
  if (!changesAnalyzableSource(scenario.diff)) {
    return graphResult;
  }
  const lexicalResult = retrieveLexically(
    scenario,
    corpus,
    Number.MAX_SAFE_INTEGER,
    options.maxTests,
    Number.MAX_SAFE_INTEGER,
  );
  const reciprocalRanks = new Map<string, number>();
  for (const ranking of [graphResult.context, lexicalResult.context]) {
    ranking.forEach((item, index) => {
      reciprocalRanks.set(
        item.path,
        (reciprocalRanks.get(item.path) ?? 0) + 1 / (60 + index + 1),
      );
    });
  }
  const selected = selectContext(
    [...reciprocalRanks]
      .map(([path, score]) => ({ path, score }))
      .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path)),
    corpus,
    options,
  );

  return {
    ...graphResult,
    ...selected,
    tests: graphResult.tests.length > 0 || graphResult.unsupportedChangeCount === 0
      ? graphResult.tests
      : lexicalResult.tests.slice(0, 1),
  };
}

export function validateEvidencePaths(
  paths: EvidencePath[],
  graph: RepositoryGraph,
): { claimedPaths: number; validPaths: number; invalidPaths: number } {
  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  const edges = new Map<string, GraphEdge>(graph.edges.map((edge) => [edge.id, edge]));
  let validPaths = 0;
  for (const path of paths) {
    const valid =
      path.nodes.length === path.edges.length + 1 &&
      path.nodes.every((node) => nodeIds.has(node.id)) &&
      path.edges.every((edge, index) => {
        const stored = edges.get(edge.id);
        return (
          stored !== undefined &&
          stored.from === path.nodes[index]?.id &&
          stored.to === path.nodes[index + 1]?.id
        );
      });
    if (valid) validPaths += 1;
  }
  return {
    claimedPaths: paths.length,
    validPaths,
    invalidPaths: paths.length - validPaths,
  };
}
