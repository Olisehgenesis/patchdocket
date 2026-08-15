import { evaluateComparison } from "./evaluate.js";
import type {
  BudgetPoint,
  ComparisonInput,
  MethodName,
  ParetoPointReport,
  ParetoReport,
} from "./types.js";

/**
 * Four predeclared, ascending character/token budget points. Character and
 * token limits both quadruple in lockstep so every point tests a strictly
 * larger, comparable context window rather than an arbitrary ratio change.
 */
export const DEFAULT_PARETO_BUDGET_POINTS: BudgetPoint[] = [
  { contextCharacterBudget: 1000, contextTokenBudget: 250 },
  { contextCharacterBudget: 2000, contextTokenBudget: 500 },
  { contextCharacterBudget: 4000, contextTokenBudget: 1000 },
  { contextCharacterBudget: 8000, contextTokenBudget: 2000 },
];

const METHOD_ORDER: MethodName[] = [
  "lexical-bm25",
  "direct-reference",
  "graph",
  "hybrid",
  "graph-no-test-edges",
];

function validateBudgetPoints(points: BudgetPoint[]): void {
  if (points.length < 4) {
    throw new Error("pareto sweep requires at least four budget points");
  }
  let previousCharacters = 0;
  let previousTokens = 0;
  const seen = new Set<string>();
  for (const point of points) {
    if (
      !Number.isInteger(point.contextCharacterBudget) ||
      point.contextCharacterBudget <= 0 ||
      !Number.isInteger(point.contextTokenBudget) ||
      point.contextTokenBudget <= 0
    ) {
      throw new Error("budget points must use positive integer character/token budgets");
    }
    const key = `${point.contextCharacterBudget}:${point.contextTokenBudget}`;
    if (seen.has(key)) {
      throw new Error(`duplicate budget point: ${key}`);
    }
    seen.add(key);
    if (
      point.contextCharacterBudget <= previousCharacters ||
      point.contextTokenBudget <= previousTokens
    ) {
      throw new Error(
        "budget points must be strictly increasing in both characters and tokens",
      );
    }
    previousCharacters = point.contextCharacterBudget;
    previousTokens = point.contextTokenBudget;
  }
}

export interface ParetoEvaluationOptions {
  maxTests: number;
  graphMaxDepth?: number;
  budgetPoints?: BudgetPoint[];
  timingMode?: "deterministic" | "measured";
}

/**
 * Runs the same production analyzer/traversal comparison
 * (`evaluateComparison`) at each predeclared budget point, holding
 * `maxTests` and `graphMaxDepth` identical across points. This isolates the
 * effect of context-length budget from every other retrieval variable, which
 * a single-budget comparison cannot do.
 *
 * No benchmark-only retrieval shortcut is introduced: every point reuses the
 * exact `evaluateMethod` code path (analyzer mapping, `InMemoryGraphStore`
 * traversal, lexical BM25, and hybrid RRF) that the single-budget comparison
 * uses.
 */
export async function evaluateParetoSweep(
  input: ComparisonInput,
  options: ParetoEvaluationOptions,
): Promise<ParetoReport> {
  const budgetPoints = options.budgetPoints ?? DEFAULT_PARETO_BUDGET_POINTS;
  validateBudgetPoints(budgetPoints);
  const graphMaxDepth = options.graphMaxDepth ?? 4;
  const timingMode = options.timingMode ?? "deterministic";
  const clock = timingMode === "measured" ? () => performance.now() : () => 0;

  const points: ParetoPointReport[] = [];
  for (const budget of budgetPoints) {
    const comparison = await evaluateComparison(input, {
      contextCharacterBudget: budget.contextCharacterBudget,
      contextTokenBudget: budget.contextTokenBudget,
      maxTests: options.maxTests,
      graphMaxDepth,
      now: clock,
    });
    points.push({ budget, methods: comparison.methods });
  }

  return {
    schemaVersion: "1.0",
    evaluator: {
      name: "patchproof-pareto-evaluation",
      maxTests: options.maxTests,
      graphMaxDepth,
      analyzerRevision: input.revision,
      graphNodeCount: input.graph.nodes.length,
      graphEdgeCount: input.graph.edges.length,
      methodOrder: METHOD_ORDER,
      budgetPoints,
      timingMode,
      timingNote:
        timingMode === "deterministic"
          ? "Clocks are fixed at zero so committed reports are byte-deterministic; every other metric is measured from production analyzer and traversal output."
          : "Preparation and retrieval latency use the local monotonic clock and are not cross-machine benchmarks.",
    },
    points,
  };
}
