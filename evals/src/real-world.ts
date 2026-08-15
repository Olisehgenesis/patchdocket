import { execFile } from "node:child_process";
import { readFile, rm, mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { indexFixture } from "./corpus.js";
import { analyzeComparisonInput, evaluateComparison } from "./evaluate.js";
import type {
  EvaluationOptions,
  MethodName,
  PathValidityMetric,
  PatchScenario,
  ScenarioMetrics,
} from "./types.js";

const execFileAsync = promisify(execFile);

interface ManifestImpactEntry {
  path: string;
  basis?: string;
  rationale: string;
}

interface ManifestScenario {
  id: string;
  kind: "positive" | "negative";
  title: string;
  commit: {
    base: string;
    head: string;
  };
  groundTruth: {
    affectedFiles: ManifestImpactEntry[];
    owedTests: ManifestImpactEntry[];
    explicitNegatives: ManifestImpactEntry[];
  };
}

export interface RealWorldManifest {
  benchmark: string;
  upstream: {
    name: string;
    repository: string;
    sourcePin: string;
    license: {
      spdx: string;
    };
  };
  scenarios: ManifestScenario[];
}

export interface RealWorldEvaluationOptions extends EvaluationOptions {
  manifestPath: string;
  runtimeRoot: string;
  timingMode?: "deterministic" | "measured";
}

export interface RealWorldScenarioAnalysis {
  id: string;
  kind: "positive" | "negative";
  base: string;
  head: string;
  checkout: string;
  corpusFileCount: number;
  corpusCharacters: number;
  graphNodeCount: number;
  graphEdgeCount: number;
  preparationMs: number;
}

export interface PositiveScenarioResult {
  id: string;
  title: string;
  affectedFileRecallAtBudget: number;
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

export interface NegativeControlResult {
  id: string;
  title: string;
  anyContextRetrieved: boolean;
  anyTestRetrieved: boolean;
  anyRetrieval: boolean;
  explicitDisconnectedHitRate: number;
  retrievedContextFiles: string[];
  retrievedTests: string[];
  characters: number;
  tokens: number;
  latencyMs: number;
  graphExecuted: boolean;
  changedSymbolCount: number;
  unsupportedChangeCount: number;
}

export interface RealWorldMethodReport {
  method: MethodName;
  positive: {
    scenarioCount: number;
    affectedFileRecallAtBudget: number;
    owedTestPrecision: number;
    owedTestRecall: number;
    disconnectedHitRate: number;
    characters: number;
    tokens: number;
    latencyMs: number;
  };
  negative: {
    scenarioCount: number;
    anyContextRate: number;
    anyTestRate: number;
    anyRetrievalRate: number;
    explicitDisconnectedHitRate: number;
    retrievedContextFileCount: number;
    retrievedTestCount: number;
    characters: number;
    tokens: number;
    latencyMs: number;
  };
  positiveScenarios: PositiveScenarioResult[];
  negativeControls: NegativeControlResult[];
}

export interface RealWorldReport {
  schemaVersion: "1.0";
  evaluator: {
    name: "patchproof-real-world-retrieval";
    benchmark: string;
    repository: string;
    sourcePin: string;
    license: string;
    contextCharacterBudget: number;
    contextTokenBudget: number;
    maxTests: number;
    graphMaxDepth: number;
    timingMode: "deterministic" | "measured";
    timingNote: string;
    includedMethods: MethodName[];
    excludedMethods: Array<{ method: string; reason: string }>;
  };
  scenarioAnalysis: RealWorldScenarioAnalysis[];
  methods: RealWorldMethodReport[];
}

function round(value: number): number {
  return Number(value.toFixed(6));
}

function mean(values: number[]): number {
  return values.length === 0
    ? 0
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function positiveResult(metric: ScenarioMetrics): PositiveScenarioResult {
  return {
    id: metric.id,
    title: metric.title,
    affectedFileRecallAtBudget: metric.affectedFileRecallAtBudget,
    owedTestPrecision: metric.owedTestPrecision,
    owedTestRecall: metric.owedTestRecall,
    disconnectedHitRate: metric.disconnectedHitRate,
    retrievedContextFiles: metric.retrievedContextFiles,
    retrievedTests: metric.retrievedTests,
    characters: metric.characters,
    tokens: metric.tokens,
    latencyMs: metric.latencyMs,
    pathValidity: metric.pathValidity,
    graphExecuted: metric.graphExecuted,
    changedSymbolCount: metric.changedSymbolCount,
    unsupportedChangeCount: metric.unsupportedChangeCount,
  };
}

function negativeResult(metric: ScenarioMetrics): NegativeControlResult {
  const anyContextRetrieved = metric.retrievedContextFiles.length > 0;
  const anyTestRetrieved = metric.retrievedTests.length > 0;
  return {
    id: metric.id,
    title: metric.title,
    anyContextRetrieved,
    anyTestRetrieved,
    anyRetrieval: anyContextRetrieved || anyTestRetrieved,
    explicitDisconnectedHitRate: metric.disconnectedHitRate,
    retrievedContextFiles: metric.retrievedContextFiles,
    retrievedTests: metric.retrievedTests,
    characters: metric.characters,
    tokens: metric.tokens,
    latencyMs: metric.latencyMs,
    graphExecuted: metric.graphExecuted,
    changedSymbolCount: metric.changedSymbolCount,
    unsupportedChangeCount: metric.unsupportedChangeCount,
  };
}

export function summarizeRealWorldMethod(
  method: MethodName,
  positiveMetrics: ScenarioMetrics[],
  negativeMetrics: ScenarioMetrics[],
): RealWorldMethodReport {
  const positiveScenarios = positiveMetrics.map(positiveResult);
  const negativeControls = negativeMetrics.map(negativeResult);
  return {
    method,
    positive: {
      scenarioCount: positiveScenarios.length,
      affectedFileRecallAtBudget: round(mean(
        positiveScenarios.map((item) => item.affectedFileRecallAtBudget),
      )),
      owedTestPrecision: round(mean(
        positiveScenarios.map((item) => item.owedTestPrecision),
      )),
      owedTestRecall: round(mean(
        positiveScenarios.map((item) => item.owedTestRecall),
      )),
      disconnectedHitRate: round(mean(
        positiveScenarios.map((item) => item.disconnectedHitRate),
      )),
      characters: positiveScenarios.reduce((sum, item) => sum + item.characters, 0),
      tokens: positiveScenarios.reduce((sum, item) => sum + item.tokens, 0),
      latencyMs: round(
        positiveScenarios.reduce((sum, item) => sum + item.latencyMs, 0),
      ),
    },
    negative: {
      scenarioCount: negativeControls.length,
      anyContextRate: round(ratio(
        negativeControls.filter((item) => item.anyContextRetrieved).length,
        negativeControls.length,
      )),
      anyTestRate: round(ratio(
        negativeControls.filter((item) => item.anyTestRetrieved).length,
        negativeControls.length,
      )),
      anyRetrievalRate: round(ratio(
        negativeControls.filter((item) => item.anyRetrieval).length,
        negativeControls.length,
      )),
      explicitDisconnectedHitRate: round(mean(
        negativeControls.map((item) => item.explicitDisconnectedHitRate),
      )),
      retrievedContextFileCount: negativeControls.reduce(
        (sum, item) => sum + item.retrievedContextFiles.length,
        0,
      ),
      retrievedTestCount: negativeControls.reduce(
        (sum, item) => sum + item.retrievedTests.length,
        0,
      ),
      characters: negativeControls.reduce((sum, item) => sum + item.characters, 0),
      tokens: negativeControls.reduce((sum, item) => sum + item.tokens, 0),
      latencyMs: round(
        negativeControls.reduce((sum, item) => sum + item.latencyMs, 0),
      ),
    },
    positiveScenarios,
    negativeControls,
  };
}

function validateManifest(value: unknown): RealWorldManifest {
  if (!value || typeof value !== "object") {
    throw new Error("real-world manifest must be an object");
  }
  const manifest = value as Partial<RealWorldManifest>;
  if (
    !manifest.benchmark ||
    !manifest.upstream?.repository ||
    !manifest.upstream.sourcePin ||
    !Array.isArray(manifest.scenarios)
  ) {
    throw new Error("real-world manifest is missing benchmark metadata");
  }
  const ids = new Set<string>();
  for (const scenario of manifest.scenarios) {
    if (
      !scenario.id ||
      !scenario.title ||
      !["positive", "negative"].includes(scenario.kind) ||
      !scenario.commit?.base ||
      !scenario.commit.head ||
      !scenario.groundTruth
    ) {
      throw new Error("real-world scenario is missing required fields");
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scenario.id)) {
      throw new Error(`invalid real-world scenario id: ${scenario.id}`);
    }
    if (ids.has(scenario.id)) {
      throw new Error(`duplicate real-world scenario id: ${scenario.id}`);
    }
    ids.add(scenario.id);
    if (
      !/^[0-9a-f]{40}$/.test(scenario.commit.base) ||
      !/^[0-9a-f]{40}$/.test(scenario.commit.head)
    ) {
      throw new Error(`${scenario.id}: commits must be full hexadecimal SHAs`);
    }
  }
  return manifest as RealWorldManifest;
}

export async function loadRealWorldManifest(
  manifestPath: string,
): Promise<RealWorldManifest> {
  return validateManifest(
    JSON.parse(await readFile(manifestPath, "utf8")) as unknown,
  );
}

export function scenarioFromManifest(
  scenario: ManifestScenario,
  diff: string,
): PatchScenario {
  return {
    id: scenario.id,
    title: scenario.title,
    diff,
    groundTruth: {
      affectedFiles: scenario.groundTruth.affectedFiles.map(({ path: file }) => file),
      affectedSymbols: [],
      owedTests: scenario.groundTruth.owedTests.map(({ path: file }) => file),
      disconnectedFiles: scenario.groundTruth.explicitNegatives.map(
        ({ path: file }) => file,
      ),
    },
  };
}

async function materializeRevision(
  repository: string,
  revision: string,
  target: string,
): Promise<void> {
  const gitDirectory = path.join(repository, ".git");
  const { stdout: pinnedRevision } = await execFileAsync(
    "git",
    [`--git-dir=${gitDirectory}`, "rev-parse", `refs/patchproof/${revision}`],
  );
  if (pinnedRevision.trim() !== revision) {
    throw new Error(`runtime repository does not pin ${revision}`);
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await execFileAsync(
    "git",
    [
      `--git-dir=${gitDirectory}`,
      `--work-tree=${target}`,
      "checkout",
      "--force",
      revision,
      "--",
      ".",
    ],
    { maxBuffer: 32 * 1024 * 1024 },
  );
}

export async function evaluateRealWorld(
  options: RealWorldEvaluationOptions,
): Promise<RealWorldReport> {
  const manifest = await loadRealWorldManifest(options.manifestPath);
  const repository = path.join(options.runtimeRoot, "repository");
  const patchRoot = path.join(options.runtimeRoot, "patches");
  const checkoutRoot = path.join(options.runtimeRoot, "checkouts");
  const timingMode = options.timingMode ?? "deterministic";
  const clock = timingMode === "measured" ? () => performance.now() : () => 0;
  const graphMaxDepth = options.graphMaxDepth ?? 4;
  const contextTokenBudget =
    options.contextTokenBudget ?? Math.ceil(options.contextCharacterBudget / 4);
  const methods = new Map<
    MethodName,
    { positive: ScenarioMetrics[]; negative: ScenarioMetrics[] }
  >();
  const scenarioAnalysis: RealWorldScenarioAnalysis[] = [];

  for (const manifestScenario of manifest.scenarios.slice().sort(
    (left, right) => left.id.localeCompare(right.id),
  )) {
    const startedAt = clock();
    const checkout = path.join(checkoutRoot, manifestScenario.id, "base");
    await materializeRevision(repository, manifestScenario.commit.base, checkout);
    const corpus = await indexFixture(checkout);
    const diff = await readFile(
      path.join(patchRoot, `${manifestScenario.id}.patch`),
      "utf8",
    );
    const scenario = scenarioFromManifest(manifestScenario, diff);
    const input = await analyzeComparisonInput(
      checkout,
      [scenario],
      corpus,
      manifestScenario.commit.base,
    );
    scenarioAnalysis.push({
      id: manifestScenario.id,
      kind: manifestScenario.kind,
      base: manifestScenario.commit.base,
      head: manifestScenario.commit.head,
      checkout: `.runtime/checkouts/${manifestScenario.id}/base`,
      corpusFileCount: corpus.length,
      corpusCharacters: corpus.reduce(
        (sum, file) => sum + file.content.length,
        0,
      ),
      graphNodeCount: input.graph.nodes.length,
      graphEdgeCount: input.graph.edges.length,
      preparationMs: round(Math.max(0, clock() - startedAt)),
    });
    const comparison = await evaluateComparison(input, {
      contextCharacterBudget: options.contextCharacterBudget,
      contextTokenBudget,
      maxTests: options.maxTests,
      graphMaxDepth,
      now: clock,
    });
    for (const methodReport of comparison.methods) {
      const metric = methodReport.scenarios[0];
      if (!metric) {
        throw new Error(`${manifestScenario.id}: ${methodReport.method} produced no result`);
      }
      const grouped = methods.get(methodReport.method) ?? {
        positive: [],
        negative: [],
      };
      grouped[manifestScenario.kind].push(metric);
      methods.set(methodReport.method, grouped);
    }
  }

  const includedMethods: MethodName[] = [
    "lexical-bm25",
    "direct-reference",
    "graph",
    "graph-no-test-edges",
  ];
  return {
    schemaVersion: "1.0",
    evaluator: {
      name: "patchproof-real-world-retrieval",
      benchmark: manifest.benchmark,
      repository: manifest.upstream.repository,
      sourcePin: manifest.upstream.sourcePin,
      license: manifest.upstream.license.spdx,
      contextCharacterBudget: options.contextCharacterBudget,
      contextTokenBudget,
      maxTests: options.maxTests,
      graphMaxDepth,
      timingMode,
      timingNote: timingMode === "deterministic"
        ? "Clocks are fixed at zero so committed reports are byte-deterministic; structural work counts remain measured."
        : "Preparation and retrieval latency use the local monotonic clock and are not cross-machine benchmarks.",
      includedMethods,
      excludedMethods: [{
        method: "hybrid",
        reason: "No production hybrid retriever exists in this revision.",
      }],
    },
    scenarioAnalysis,
    methods: includedMethods.map((method) => {
      const grouped = methods.get(method);
      if (!grouped) {
        throw new Error(`${method} produced no results`);
      }
      return summarizeRealWorldMethod(
        method,
        grouped.positive,
        grouped.negative,
      );
    }),
  };
}
