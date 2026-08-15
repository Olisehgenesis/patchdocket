import type { ComparisonReport, EvaluationReport, MethodReport } from "./types.js";

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function toJson(report: EvaluationReport | ComparisonReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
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
      "selects under the shared budget. It retains graph evidence and test obligations; only when the analyzer " +
      "reports unsupported changes and graph returns no test does it admit one lexical test.",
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
