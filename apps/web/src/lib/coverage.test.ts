import { describe, expect, it } from "vitest";
import type { ContextObligation, GraphNode, PatchAnalysis, TestObligation } from "@patchproof/shared";
import { computeCoverage } from "./coverage";

function node(id: string, label = id): GraphNode {
  return { id, kind: "symbol", label };
}

function obligationTracing(id: string): ContextObligation {
  return {
    node: node(`ctx:${id}`),
    reason: "reason",
    score: 0.9,
    path: {
      nodes: [node(`ctx:${id}`), node(id)],
      edges: [{ id: `e-${id}`, kind: "CALLS", from: `ctx:${id}`, to: id, confidence: 0.9 }],
      score: 0.9,
      reason: "reason"
    }
  };
}

function testTracing(id: string): TestObligation {
  return {
    test: node(`test:${id}`),
    command: `run ${id}`,
    reason: "reason",
    path: {
      nodes: [node(`test:${id}`), node(id)],
      edges: [{ id: `t-${id}`, kind: "COVERS", from: `test:${id}`, to: id, confidence: 0.9 }],
      score: 0.9,
      reason: "reason"
    }
  };
}

function analysis(overrides: Partial<PatchAnalysis>): PatchAnalysis {
  return {
    analysisId: "a",
    repositoryId: "r",
    revision: "rev",
    changedSymbols: [],
    context: [],
    tests: [],
    unsupportedChanges: [],
    metrics: { analyzedAt: "now", durationMs: 1, graphNodeCount: 1, graphEdgeCount: 1 },
    ...overrides
  };
}

describe("computeCoverage", () => {
  it("returns null percent for zero changed symbols instead of NaN or a misleading 0/100", () => {
    const result = computeCoverage(analysis({ changedSymbols: [] }));
    expect(result).toEqual({ tracedCount: 0, totalCount: 0, percent: null });
  });

  it("traces a changed symbol reachable through a context evidence path", () => {
    const result = computeCoverage(
      analysis({
        changedSymbols: [{ symbolId: "sym:a", changeKind: "modified", location: { path: "a.ts", startLine: 1, endLine: 2 } }],
        context: [obligationTracing("sym:a")]
      })
    );
    expect(result).toEqual({ tracedCount: 1, totalCount: 1, percent: 100 });
  });

  it("traces a changed symbol reachable only through a test evidence path", () => {
    const result = computeCoverage(
      analysis({
        changedSymbols: [{ symbolId: "sym:a", changeKind: "modified", location: { path: "a.ts", startLine: 1, endLine: 2 } }],
        tests: [testTracing("sym:a")]
      })
    );
    expect(result).toEqual({ tracedCount: 1, totalCount: 1, percent: 100 });
  });

  it("does not count a symbol as traced merely because it is absent from unsupportedChanges", () => {
    // Regression guard: the old formula derived coverage from unsupportedChanges (a list of
    // line ranges) instead of real evidence paths, so an untraced symbol with no matching
    // unsupported range was wrongly counted as "covered".
    const result = computeCoverage(
      analysis({
        changedSymbols: [
          { symbolId: "sym:traced", changeKind: "modified", location: { path: "a.ts", startLine: 1, endLine: 2 } },
          { symbolId: "sym:untraced", changeKind: "modified", location: { path: "b.ts", startLine: 1, endLine: 2 } }
        ],
        context: [obligationTracing("sym:traced")],
        unsupportedChanges: []
      })
    );
    expect(result).toEqual({ tracedCount: 1, totalCount: 2, percent: 50 });
  });

  it("keeps unsupportedChanges out of the ratio even when its length happens to differ from the untraced count", () => {
    const result = computeCoverage(
      analysis({
        changedSymbols: [
          { symbolId: "sym:traced", changeKind: "modified", location: { path: "a.ts", startLine: 1, endLine: 2 } },
          { symbolId: "sym:untraced", changeKind: "modified", location: { path: "b.ts", startLine: 1, endLine: 2 } }
        ],
        context: [obligationTracing("sym:traced")],
        // Three unrelated unsupported ranges — an unrelated unit that must not distort the ratio.
        unsupportedChanges: [
          { path: "c.ts", startLine: 1, endLine: 2 },
          { path: "c.ts", startLine: 5, endLine: 6 },
          { path: "d.ts", startLine: 1, endLine: 1 }
        ]
      })
    );
    expect(result).toEqual({ tracedCount: 1, totalCount: 2, percent: 50 });
  });
});
