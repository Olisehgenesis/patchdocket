import { analyzeRepository } from "@patchproof/analyzer";
import type { RepositoryGraph } from "@patchproof/shared";
import {
  ablateTestEdges,
  retrieveFromGraph,
  retrieveHybrid,
  validateEvidencePaths,
} from "./graph.js";
import { retrieveLexically } from "./lexical.js";
import type {
  AggregateMetrics,
  ComparisonInput,
  ComparisonReport,
  EvaluationOptions,
  EvaluationReport,
  IndexedFile,
  MethodName,
  MethodReport,
  PatchScenario,
  RetrievalResult,
  ScenarioMetrics,
} from "./types.js";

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

function scoreScenario(
  scenario: PatchScenario,
  retrieval: RetrievalResult,
  latencyMs: number,
  graph?: RepositoryGraph,
): ScenarioMetrics {
  const retrievedFiles = retrieval.context.map((item) => item.path);
  const retrievedSymbols = retrieval.context.flatMap((item) => item.symbols);
  const retrievedTests = retrieval.tests.map((item) => item.path);
  const fileHits = intersectionSize(retrievedFiles, scenario.groundTruth.affectedFiles);
  const symbolHits = intersectionSize(retrievedSymbols, scenario.groundTruth.affectedSymbols);
  const testHits = intersectionSize(retrievedTests, scenario.groundTruth.owedTests);
  const negativeHits = intersectionSize(
    [...retrievedFiles, ...retrievedTests],
    scenario.groundTruth.disconnectedFiles,
  );
  const expectedContextCount =
    scenario.groundTruth.affectedFiles.length + scenario.groundTruth.affectedSymbols.length;
  const pathCounts = graph
    ? validateEvidencePaths(retrieval.evidencePaths ?? [], graph)
    : { claimedPaths: 0, validPaths: 0, invalidPaths: 0 };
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
    pathValidity: graph
      ? { status: "available", ...pathCounts }
      : {
          status: "unavailable",
          ...pathCounts,
          reason: "This retrieval method makes no graph evidence-path claims.",
        },
    graphExecuted: retrieval.graphExecuted ?? false,
    changedSymbolCount: retrieval.changedSymbolCount ?? 0,
    unsupportedChangeCount: retrieval.unsupportedChangeCount ?? 0,
  };
}

function aggregate(scenarios: ScenarioMetrics[]): AggregateMetrics {
  const claimedPaths = scenarios.reduce((sum, item) => sum + item.pathValidity.claimedPaths, 0);
  const validPaths = scenarios.reduce((sum, item) => sum + item.pathValidity.validPaths, 0);
  const invalidPaths = scenarios.reduce((sum, item) => sum + item.pathValidity.invalidPaths, 0);
  const pathAvailable = scenarios.some((item) => item.pathValidity.status === "available");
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
    latencyMs: round(scenarios.reduce((sum, item) => sum + item.latencyMs, 0)),
    pathValidity: {
      status: pathAvailable ? "available" : "unavailable",
      claimedPaths,
      validPaths,
      invalidPaths,
      ...(pathAvailable ? {} : { reason: "This method makes no graph evidence-path claims." }),
    },
  };
}

export function evaluateScenario(
  scenario: PatchScenario,
  corpus: IndexedFile[],
  options: EvaluationOptions,
): ScenarioMetrics {
  const now = options.now ?? (() => performance.now());
  const startedAt = now();
  const retrieval = retrieveLexically(
    scenario,
    corpus,
    options.contextCharacterBudget,
    options.maxTests,
    options.contextTokenBudget,
  );
  return scoreScenario(scenario, retrieval, Math.max(0, now() - startedAt));
}

export function evaluate(
  scenarios: PatchScenario[],
  corpus: IndexedFile[],
  options: EvaluationOptions,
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
      maxTests: options.maxTests,
    },
    aggregate: aggregate(results),
    scenarios: results,
  };
}

async function evaluateMethod(
  method: MethodName,
  input: ComparisonInput,
  options: {
    contextCharacterBudget: number;
    contextTokenBudget: number;
    maxTests: number;
    graphMaxDepth: number;
    now: (() => number) | undefined;
  },
): Promise<MethodReport> {
  const now = options.now ?? (() => performance.now());
  const graph = method === "graph-no-test-edges"
    ? ablateTestEdges(input.graph)
    : input.graph;
  const results: ScenarioMetrics[] = [];
  for (const scenario of input.scenarios.slice().sort((left, right) => left.id.localeCompare(right.id))) {
    const startedAt = now();
    const retrieval = method === "lexical-bm25"
      ? retrieveLexically(
          scenario,
          input.corpus,
          options.contextCharacterBudget,
          options.maxTests,
          options.contextTokenBudget,
        )
      : method === "hybrid"
        ? await retrieveHybrid(scenario, input.corpus, graph, {
            contextCharacterBudget: options.contextCharacterBudget,
            contextTokenBudget: options.contextTokenBudget,
            maxTests: options.maxTests,
            maxDepth: options.graphMaxDepth,
          })
        : await retrieveFromGraph(scenario, input.corpus, graph, {
          contextCharacterBudget: options.contextCharacterBudget,
          contextTokenBudget: options.contextTokenBudget,
          maxTests: options.maxTests,
          maxDepth: method === "direct-reference" ? 1 : options.graphMaxDepth,
        });
    results.push(scoreScenario(
      scenario,
      retrieval,
      Math.max(0, now() - startedAt),
      method === "lexical-bm25" ? undefined : graph,
    ));
  }
  return { method, aggregate: aggregate(results), scenarios: results };
}

export async function evaluateComparison(
  input: ComparisonInput,
  options: EvaluationOptions,
): Promise<ComparisonReport> {
  const normalized = {
    contextCharacterBudget: options.contextCharacterBudget,
    contextTokenBudget: options.contextTokenBudget ?? Math.ceil(options.contextCharacterBudget / 4),
    maxTests: options.maxTests,
    graphMaxDepth: options.graphMaxDepth ?? 4,
    now: options.now,
  };
  const methods: MethodName[] = [
    "lexical-bm25",
    "direct-reference",
    "graph",
    "hybrid",
    "graph-no-test-edges",
  ];
  const reports: MethodReport[] = [];
  for (const method of methods) reports.push(await evaluateMethod(method, input, normalized));
  return {
    schemaVersion: "2.0",
    evaluator: {
      name: "patchproof-retrieval-comparison",
      contextCharacterBudget: normalized.contextCharacterBudget,
      contextTokenBudget: normalized.contextTokenBudget,
      maxTests: normalized.maxTests,
      graphMaxDepth: normalized.graphMaxDepth,
      analyzerRevision: input.revision,
      graphNodeCount: input.graph.nodes.length,
      graphEdgeCount: input.graph.edges.length,
    },
    methods: reports,
  };
}

export async function analyzeComparisonInput(
  fixtureRoot: string,
  scenarios: PatchScenario[],
  corpus: IndexedFile[],
  revision = "fixture",
): Promise<ComparisonInput> {
  const graph = await analyzeRepository({ repositoryPath: fixtureRoot, revision });
  return { fixtureRoot, scenarios, corpus, graph, revision };
}
