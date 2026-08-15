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
}

export interface PathValidityMetric {
  status: "unavailable";
  claimedPaths: number;
  validPaths: number;
  invalidPaths: number;
  reason: string;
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
  maxTests: number;
  now?: () => number;
}
