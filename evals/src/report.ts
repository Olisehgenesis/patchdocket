import type { EvaluationReport } from "./types.js";

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function toJson(report: EvaluationReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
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
    "> Path validity: unavailable for this baseline because lexical retrieval makes no evidence-path claims.",
    ""
  ].join("\n");
}
