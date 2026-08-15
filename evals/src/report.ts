import type { RealWorldMethodReport, RealWorldReport } from "./real-world.js";
import type {
  ComparisonReport,
  EvaluationReport,
  MethodName,
  MethodReport,
  ParetoReport,
} from "./types.js";

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function toJson(
  report: EvaluationReport | ComparisonReport | RealWorldReport | ParetoReport,
): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

function realWorldMethodRow(report: RealWorldMethodReport): string {
  return `| ${report.method} | ${percent(report.positive.affectedFileRecallAtBudget)} | ` +
    `${percent(report.positive.owedTestPrecision)} | ` +
    `${percent(report.positive.owedTestRecall)} | ` +
    `${percent(report.negative.anyContextRate)} | ` +
    `${percent(report.negative.anyTestRate)} | ` +
    `${percent(report.negative.anyRetrievalRate)} | ` +
    `${percent(report.negative.explicitDisconnectedHitRate)} |`;
}

export function realWorldToMarkdown(report: RealWorldReport): string {
  const graphTotals = report.scenarioAnalysis.reduce(
    (totals, scenario) => ({
      nodes: totals.nodes + scenario.graphNodeCount,
      edges: totals.edges + scenario.graphEdgeCount,
      files: totals.files + scenario.corpusFileCount,
      characters: totals.characters + scenario.corpusCharacters,
    }),
    { nodes: 0, edges: 0, files: 0, characters: 0 },
  );
  const scenarioRows = report.scenarioAnalysis.map((scenario) =>
    `| ${scenario.id} | ${scenario.kind} | \`${scenario.base.slice(0, 8)}\` | ` +
    `${scenario.corpusFileCount} | ${scenario.graphNodeCount} | ` +
    `${scenario.graphEdgeCount} | ${scenario.preparationMs.toFixed(3)} |`
  );
  return [
    "# PatchProof real-world retrieval evaluation",
    "",
    `Benchmark: **${report.evaluator.benchmark}** from ` +
      `[${report.evaluator.repository}](${report.evaluator.repository.replace(/\.git$/, "")}) ` +
      `(${report.evaluator.license}, pin \`${report.evaluator.sourcePin}\`).`,
    "",
    `All methods use the same **${report.evaluator.contextCharacterBudget}-character**, ` +
      `**${report.evaluator.contextTokenBudget}-token**, and ` +
      `**${report.evaluator.maxTests}-test** limits. Graph depth is ` +
      `**${report.evaluator.graphMaxDepth}** and direct reference is depth 1.`,
    "",
    "## Positive historical patches",
    "",
    "| Method | File recall | Test precision | Test recall |",
    "| --- | ---: | ---: | ---: |",
    ...report.methods.map((method) =>
      `| ${method.method} | ${percent(method.positive.affectedFileRecallAtBudget)} | ` +
      `${percent(method.positive.owedTestPrecision)} | ` +
      `${percent(method.positive.owedTestRecall)} |`
    ),
    "",
    "## Negative controls",
    "",
    "Recall is intentionally not defined for empty ground-truth sets. False-positive " +
      "rates report whether a documentation/CI-only patch retrieved any TypeScript context or test.",
    "",
    "| Method | Positive file recall | Positive test precision | Positive test recall | Negative context FP | Negative test FP | Negative any FP | Explicit disconnected hits |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...report.methods.map(realWorldMethodRow),
    "",
    "## Materialized base analyses",
    "",
    `Across scenario revisions the evaluator indexed **${graphTotals.files} files** / ` +
      `**${graphTotals.characters} characters** and built **${graphTotals.nodes} nodes** / ` +
      `**${graphTotals.edges} edges**. Counts include repeated files across independent base revisions.`,
    "",
    "| Scenario | Kind | Base | Corpus files | Graph nodes | Graph edges | Preparation ms |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: |",
    ...scenarioRows,
    "",
    `Timing mode: **${report.evaluator.timingMode}**. ${report.evaluator.timingNote}`,
    "",
  ].join("\n");
}

function methodRow(report: MethodReport): string {
  const metric = report.aggregate;
  const pathValidity = metric.pathValidity.status === "available"
    ? `${metric.pathValidity.validPaths}/${metric.pathValidity.claimedPaths}`
    : "n/a";
  return `| ${report.method} | ${percent(metric.affectedFileRecallAtBudget)} | ` +
    `${percent(metric.affectedSymbolRecallAtBudget)} | ${percent(metric.owedTestPrecision)} | ` +
    `${percent(metric.owedTestRecall)} | ${percent(metric.disconnectedHitRate)} | ` +
    `${metric.characters} | ${metric.tokens} | ${pathValidity} | ${metric.latencyMs.toFixed(3)} |`;
}

export function comparisonToMarkdown(report: ComparisonReport): string {
  return [
    "# PatchProof retrieval comparison",
    "",
    `All methods use the same **${report.evaluator.contextCharacterBudget}-character** and ` +
      `**${report.evaluator.contextTokenBudget}-token** context caps, with at most ` +
      `**${report.evaluator.maxTests} tests**. Graph traversal depth is ` +
      `**${report.evaluator.graphMaxDepth}**; direct-reference traversal is fixed at depth 1.`,
    "",
    `Analyzer output: **${report.evaluator.graphNodeCount} nodes**, ` +
      `**${report.evaluator.graphEdgeCount} edges** at revision \`${report.evaluator.analyzerRevision}\`.`,
    "",
    "| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths | Latency ms |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...report.methods.map(methodRow),
    "",
    "The hybrid applies reciprocal-rank fusion (k=60) to complete graph and lexical context rankings, then " +
      "selects under the shared budget. It retains graph evidence and test obligations, suppresses lexical " +
      "fallback for non-TypeScript patches, and admits at most one lexical test only for unsupported TypeScript changes.",
    "",
    "The ablation removes all edges originating at test nodes, isolating test-coverage evidence. " +
      "Metrics are reported without asserting that graph retrieval wins every measure.",
    "",
    "A scenario with zero claimed paths indicates that its diff could not seed a traversable analyzer symbol; " +
      "the JSON report exposes `changedSymbolCount`, `unsupportedChangeCount`, and `graphExecuted` per scenario.",
    "",
  ].join("\n");
}

export function toMarkdown(report: EvaluationReport): string {
  const rows = report.scenarios.map((scenario) =>
    `| ${scenario.id} | ${percent(scenario.affectedContextRecallAtBudget)} | ` +
    `${percent(scenario.owedTestPrecision)} | ${percent(scenario.owedTestRecall)} | ` +
    `${scenario.characters} | ${scenario.tokens} | ${scenario.latencyMs.toFixed(3)} |`
  );
  return [
    "# PatchProof lexical baseline",
    "",
    `Context budget: **${report.evaluator.contextCharacterBudget} characters**. ` +
      `Test limit: **${report.evaluator.maxTests}**.`,
    "",
    "| Metric | Macro average |",
    "| --- | ---: |",
    `| Affected-context recall@budget | ${percent(report.aggregate.affectedContextRecallAtBudget)} |`,
    `| Affected-file recall@budget | ${percent(report.aggregate.affectedFileRecallAtBudget)} |`,
    `| Affected-symbol recall@budget | ${percent(report.aggregate.affectedSymbolRecallAtBudget)} |`,
    `| Owed-test precision | ${percent(report.aggregate.owedTestPrecision)} |`,
    `| Owed-test recall | ${percent(report.aggregate.owedTestRecall)} |`,
    `| Disconnected hit rate | ${percent(report.aggregate.disconnectedHitRate)} |`,
    `| Characters retrieved | ${report.aggregate.characters} |`,
    `| Tokens retrieved | ${report.aggregate.tokens} |`,
    `| Evaluation latency (ms) | ${report.aggregate.latencyMs.toFixed(3)} |`,
    "",
    "| Scenario | Context recall | Test precision | Test recall | Characters | Tokens | Latency ms |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows,
    "",
  ].join("\n");
}

function budgetLabel(budget: { contextCharacterBudget: number; contextTokenBudget: number }): string {
  return `${budget.contextCharacterBudget}c / ${budget.contextTokenBudget}t`;
}

function paretoMethodRow(report: MethodReport, includeLatency: boolean): string {
  const metric = report.aggregate;
  const pathValidity = metric.pathValidity.status === "available"
    ? `${metric.pathValidity.validPaths}/${metric.pathValidity.claimedPaths}`
    : "n/a";
  const base = `| ${report.method} | ${percent(metric.affectedFileRecallAtBudget)} | ` +
    `${percent(metric.affectedSymbolRecallAtBudget)} | ${percent(metric.owedTestPrecision)} | ` +
    `${percent(metric.owedTestRecall)} | ${percent(metric.disconnectedHitRate)} | ` +
    `${metric.characters} | ${metric.tokens} | ${pathValidity}`;
  return includeLatency ? `${base} | ${metric.latencyMs.toFixed(3)} |` : `${base} |`;
}

/**
 * Renders a byte-deterministic report (in the default `deterministic` timing
 * mode) that shows, per predeclared budget point, the identical metrics as
 * the single-budget comparison, plus a per-method curve across budgets so a
 * reader can see whether a method's quality gain tracks its context-length
 * budget rather than retrieval quality. Latency is included only when the
 * evaluator ran in the explicitly measured, non-deterministic timing mode.
 */
export function paretoToMarkdown(report: ParetoReport): string {
  const includeLatency = report.evaluator.timingMode === "measured";
  const header = includeLatency
    ? "| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths | Latency ms |"
    : "| Method | File recall | Symbol recall | Test precision | Test recall | Disconnected hits ↓ | Characters | Tokens | Valid paths |";
  const separator = includeLatency
    ? "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
    : "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |";

  const pointSections = report.points.flatMap((point) => [
    `### Budget: ${budgetLabel(point.budget)}`,
    "",
    header,
    separator,
    ...point.methods.map((method) => paretoMethodRow(method, includeLatency)),
    "",
  ]);

  const curveSections = report.evaluator.methodOrder.flatMap((methodName: MethodName) => {
    const rows = report.points.map((point) => {
      const method = point.methods.find((candidate) => candidate.method === methodName);
      if (!method) return `| ${budgetLabel(point.budget)} | n/a | n/a | n/a | n/a | n/a |`;
      const metric = method.aggregate;
      const pathValidity = metric.pathValidity.status === "available"
        ? `${metric.pathValidity.validPaths}/${metric.pathValidity.claimedPaths}`
        : "n/a";
      return `| ${budgetLabel(point.budget)} | ${percent(metric.affectedFileRecallAtBudget)} | ` +
        `${percent(metric.owedTestRecall)} | ${percent(metric.disconnectedHitRate)} | ` +
        `${metric.characters} | ${pathValidity} |`;
    });
    return [
      `### ${methodName}`,
      "",
      "| Budget | File recall | Test recall | Disconnected hits ↓ | Characters | Valid paths |",
      "| --- | ---: | ---: | ---: | ---: | ---: |",
      ...rows,
      "",
    ];
  });

  return [
    "# PatchProof Pareto budget evaluation",
    "",
    `Sweeps **${report.points.length} predeclared budget points** — ` +
      `${report.evaluator.budgetPoints.map(budgetLabel).join(", ")} — holding ` +
      `**${report.evaluator.maxTests}-test** and **graph depth ${report.evaluator.graphMaxDepth}** ` +
      "limits identical at every point. This isolates the effect of context-length budget from " +
      "every other retrieval variable, which a single-budget comparison cannot do.",
    "",
    `Analyzer output: **${report.evaluator.graphNodeCount} nodes**, ` +
      `**${report.evaluator.graphEdgeCount} edges** at revision \`${report.evaluator.analyzerRevision}\`.`,
    "",
    `Timing mode: **${report.evaluator.timingMode}**. ${report.evaluator.timingNote}`,
    "",
    "## Per-budget comparison",
    "",
    ...pointSections,
    "## Method curves across budget (the Pareto frontier)",
    "",
    "Each method's own recall/context/valid-path trend as the budget grows, holding method, " +
      "max-test count, and graph depth fixed. This is the direct evidence for whether a method's " +
      "gains track more context budget rather than retrieval quality, and lets a reader identify " +
      "the budget at which a method's marginal recall gain flattens.",
    "",
    ...curveSections,
  ].join("\n");
}
