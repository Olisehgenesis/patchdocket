import type { ContextObligation, PatchAnalysis, TestObligation } from "@patchproof/shared";

export interface CoverageSummary {
  tracedCount: number;
  totalCount: number;
  /**
   * Percentage of changed symbols reachable via at least one recorded evidence path.
   * `null` when there are no changed symbols to trace (a vacuous, not a zero, coverage state).
   */
  percent: number | null;
}

/**
 * A changed symbol counts as "traced" when it is the terminal node (the changed target) of at
 * least one context or test evidence path — the same source-backed proof already rendered in the
 * UI. This intentionally ignores `unsupportedChanges` (a list of unsupported *line ranges*, a
 * different unit) so the percentage never mixes symbol counts with range counts.
 */
export function computeCoverage(
  analysis: Pick<PatchAnalysis, "changedSymbols" | "context" | "tests">
): CoverageSummary {
  const totalCount = analysis.changedSymbols.length;
  if (totalCount === 0) {
    return { tracedCount: 0, totalCount: 0, percent: null };
  }

  const tracedSymbolIds = new Set<string>();
  const record = (obligation: ContextObligation | TestObligation) => {
    const changedNode = obligation.path.nodes.at(-1);
    if (changedNode) tracedSymbolIds.add(changedNode.id);
  };
  analysis.context.forEach(record);
  analysis.tests.forEach(record);

  const tracedCount = analysis.changedSymbols.filter((symbol) =>
    tracedSymbolIds.has(symbol.symbolId)
  ).length;

  return {
    tracedCount,
    totalCount,
    percent: Math.round((tracedCount / totalCount) * 100)
  };
}
