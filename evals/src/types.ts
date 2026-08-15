import type { EvidencePath, RepositoryGraph } from "@patchproof/shared";

export interface ScenarioGroundTruth {
  affectedFiles: string[];
  affectedSymbols: string[];
  owedTests: string[];
  disconnectedFiles: string[];
}

export interface PatchScenario {
  id: string;
  title: string;
  diff: string;
  groundTruth: ScenarioGroundTruth;
}

export interface IndexedFile {
  path: string;
  content: string;
  terms: string[];
  symbols: string[];
  isTest: boolean;
}

export interface RetrievalItem {
  path: string;
  score: number;
  characters: number;
  tokens: number;
  symbols: string[];
}

export interface RetrievalResult {
  context: RetrievalItem[];
  tests: RetrievalItem[];
  characters: number;
  tokens: number;
  evidencePaths?: EvidencePath[];
  graphExecuted?: boolean;
  changedSymbolCount?: number;
  unsupportedChangeCount?: number;
}

export type MethodName =
  | "lexical-bm25"
  | "direct-reference"
  | "graph"
  | "hybrid"
  | "graph-no-test-edges";

export interface PathValidityMetric {
  status: "available" | "unavailable";
  claimedPaths: number;
  validPaths: number;
  invalidPaths: number;
  reason?: string;
}

export interface ScenarioMetrics {
  id: string;
  title: string;
  affectedContextRecallAtBudget: number;
  affectedFileRecallAtBudget: number;
  affectedSymbolRecallAtBudget: number;
  owedTestPrecision: number;
  owedTestRecall: number;
  disconnectedHitRate: number;
  retrievedContextFiles: string[];
  retrievedTests: string[];
  characters: number;
  tokens: number;
  latencyMs: number;
  pathValidity: PathValidityMetric;
  graphExecuted: boolean;
  changedSymbolCount: number;
  unsupportedChangeCount: number;
}

export interface AggregateMetrics {
  scenarioCount: number;
  affectedContextRecallAtBudget: number;
  affectedFileRecallAtBudget: number;
  affectedSymbolRecallAtBudget: number;
  owedTestPrecision: number;
  owedTestRecall: number;
  disconnectedHitRate: number;
  characters: number;
  tokens: number;
  latencyMs: number;
  pathValidity: PathValidityMetric;
}

export interface MethodReport {
  method: MethodName;
  aggregate: AggregateMetrics;
  scenarios: ScenarioMetrics[];
}

export interface ComparisonReport {
  schemaVersion: "2.0";
  evaluator: {
    name: "patchproof-retrieval-comparison";
    contextCharacterBudget: number;
    contextTokenBudget: number;
    maxTests: number;
    graphMaxDepth: number;
    analyzerRevision: string;
    graphNodeCount: number;
    graphEdgeCount: number;
  };
  methods: MethodReport[];
}

export interface EvaluationReport {
  schemaVersion: "1.0";
  evaluator: {
    name: "lexical-baseline";
    contextCharacterBudget: number;
    maxTests: number;
  };
  aggregate: AggregateMetrics;
  scenarios: ScenarioMetrics[];
}

export interface EvaluationOptions {
  contextCharacterBudget: number;
  contextTokenBudget?: number;
  maxTests: number;
  graphMaxDepth?: number;
  now?: () => number;
}

export interface ComparisonInput {
  fixtureRoot: string;
  scenarios: PatchScenario[];
  corpus: IndexedFile[];
  graph: RepositoryGraph;
  revision: string;
}

export interface BudgetPoint {
  contextCharacterBudget: number;
  contextTokenBudget: number;
}

export interface ParetoPointReport {
  budget: BudgetPoint;
  methods: MethodReport[];
}

export interface ParetoReport {
  schemaVersion: "1.0";
  evaluator: {
    name: "patchproof-pareto-evaluation";
    maxTests: number;
    graphMaxDepth: number;
    analyzerRevision: string;
    graphNodeCount: number;
    graphEdgeCount: number;
    methodOrder: MethodName[];
    budgetPoints: BudgetPoint[];
    timingMode: "deterministic" | "measured";
    timingNote: string;
  };
  points: ParetoPointReport[];
}
