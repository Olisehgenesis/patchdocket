import type {
  AnalyzePatchRequest,
  ContextObligation,
  EvidencePath,
  GraphEdge,
  GraphNode,
  PatchAnalysis,
  SourceLocation,
  TestObligation
} from "@patchproof/shared";

export const demoRequest: AnalyzePatchRequest = {
  repositoryPath: "github.com/acme/meridian",
  revision: "9f7c2ad",
  maxDepth: 4,
  contextTokenBudget: 12000,
  unifiedDiff: `diff --git a/src/checkout/calculateTotal.ts b/src/checkout/calculateTotal.ts
index c1e31ad..4fa21d8 100644
--- a/src/checkout/calculateTotal.ts
+++ b/src/checkout/calculateTotal.ts
@@ -28,7 +28,13 @@ export function calculateTotal(cart: Cart, region: Region) {
-  const tax = subtotal * region.taxRate;
+  const tax = calculateRegionalTax(subtotal, region);
+  if (cart.coupon?.taxExempt) {
+    return { subtotal, tax: 0, total: subtotal };
+  }
   return { subtotal, tax, total: subtotal + tax };
 }`
};

const location = (path: string, startLine: number, endLine = startLine): SourceLocation => ({
  path,
  startLine,
  endLine
});

const nodes = {
  patch: {
    id: "patch:9f7c2ad",
    kind: "patch",
    label: "checkout tax patch",
    location: location("src/checkout/calculateTotal.ts", 28, 36)
  },
  calculate: {
    id: "symbol:calculateTotal",
    kind: "symbol",
    label: "calculateTotal",
    location: location("src/checkout/calculateTotal.ts", 19, 38)
  },
  route: {
    id: "entrypoint:checkout",
    kind: "entrypoint",
    label: "POST /api/checkout",
    location: location("src/api/routes/checkout.ts", 44, 91)
  },
  job: {
    id: "entrypoint:invoice-job",
    kind: "entrypoint",
    label: "invoice.finalize worker",
    location: location("src/workers/finalizeInvoice.ts", 16, 54)
  },
  preview: {
    id: "symbol:previewOrder",
    kind: "symbol",
    label: "previewOrder",
    location: location("src/orders/previewOrder.ts", 31, 70)
  },
  config: {
    id: "config:tax-rounding",
    kind: "config",
    label: "TAX_ROUNDING_MODE",
    location: location("src/config/tax.ts", 8, 12)
  },
  testCheckout: {
    id: "test:checkout",
    kind: "test",
    label: "checkout totals integration",
    location: location("test/checkout/totals.test.ts", 12, 118)
  },
  testInvoice: {
    id: "test:invoice",
    kind: "test",
    label: "invoice finalization",
    location: location("test/workers/finalizeInvoice.test.ts", 20, 87)
  },
  dynamic: {
    id: "symbol:couponPolicy",
    kind: "symbol",
    label: "coupon policy adapter",
    location: location("src/promotions/loadPolicy.ts", 21, 27)
  }
} satisfies Record<string, GraphNode>;

const edge = (
  id: string,
  kind: GraphEdge["kind"],
  from: GraphNode,
  to: GraphNode,
  confidence: number,
  evidence = from.location
): GraphEdge => ({
  id,
  kind,
  from: from.id,
  to: to.id,
  confidence,
  evidence
});

const path = (
  pathNodes: GraphNode[],
  edges: GraphEdge[],
  score: number,
  reason: string
): EvidencePath => ({ nodes: pathNodes, edges, score, reason });

const calculateToRoute = path(
  [nodes.patch, nodes.calculate, nodes.route],
  [
    edge("e:patch-calc", "MODIFIES", nodes.patch, nodes.calculate, 1),
    edge("e:route-calc", "CALLS", nodes.route, nodes.calculate, 0.99)
  ],
  0.98,
  "The checkout route calls the changed total calculation directly."
);

const calculateToJob = path(
  [nodes.patch, nodes.calculate, nodes.job],
  [
    edge("e:patch-calc-2", "MODIFIES", nodes.patch, nodes.calculate, 1),
    edge("e:job-calc", "CALLS", nodes.job, nodes.calculate, 0.96)
  ],
  0.93,
  "Invoice finalization reuses the changed calculation."
);

const calculateToPreview = path(
  [nodes.patch, nodes.calculate, nodes.preview, nodes.config],
  [
    edge("e:patch-calc-3", "MODIFIES", nodes.patch, nodes.calculate, 1),
    edge("e:preview-calc", "CALLS", nodes.preview, nodes.calculate, 0.94),
    edge("e:preview-config", "READS_CONFIG", nodes.preview, nodes.config, 0.91)
  ],
  0.88,
  "Order previews share the calculation and depend on tax rounding configuration."
);

const context: ContextObligation[] = [
  {
    node: nodes.route,
    reason: "Public checkout totals now branch on coupon tax exemption.",
    score: 0.98,
    path: calculateToRoute
  },
  {
    node: nodes.job,
    reason: "Asynchronous invoice totals can diverge from checkout totals.",
    score: 0.93,
    path: calculateToJob
  },
  {
    node: nodes.config,
    reason: "Regional tax output still passes through configured rounding behavior.",
    score: 0.88,
    path: calculateToPreview
  }
];

const tests: TestObligation[] = [
  {
    test: nodes.testCheckout,
    command: "pnpm vitest run test/checkout/totals.test.ts",
    reason: "Covers the primary checkout entrypoint and total calculation.",
    path: path(
      [nodes.calculate, nodes.route, nodes.testCheckout],
      [
        edge("e:route-calc-test", "CALLS", nodes.route, nodes.calculate, 0.99),
        edge("e:test-route", "COVERS", nodes.testCheckout, nodes.route, 0.98)
      ],
      0.97,
      "Direct coverage of the affected checkout route."
    )
  },
  {
    test: nodes.testInvoice,
    command: "pnpm vitest run test/workers/finalizeInvoice.test.ts",
    reason: "Checks the second entrypoint that reuses the changed calculation.",
    path: path(
      [nodes.calculate, nodes.job, nodes.testInvoice],
      [
        edge("e:job-calc-test", "CALLS", nodes.job, nodes.calculate, 0.96),
        edge("e:test-job", "COVERS", nodes.testInvoice, nodes.job, 0.94)
      ],
      0.92,
      "Coverage reaches the invoice worker through a source-backed call."
    )
  }
];

export const demoAnalysis: PatchAnalysis = {
  analysisId: "demo-checkout-tax",
  repositoryId: "github.com/acme/meridian",
  revision: "9f7c2ad",
  changedSymbols: [
    {
      symbolId: nodes.calculate.id,
      changeKind: "modified",
      location: location("src/checkout/calculateTotal.ts", 28, 36)
    },
    {
      symbolId: nodes.dynamic.id,
      changeKind: "modified",
      location: location("src/promotions/loadPolicy.ts", 21, 27)
    }
  ],
  context,
  tests,
  unsupportedChanges: [location("src/promotions/loadPolicy.ts", 21, 27)],
  metrics: {
    analyzedAt: "2026-08-15T14:28:10.000Z",
    durationMs: 842,
    graphNodeCount: 18427,
    graphEdgeCount: 31602
  }
};

export const changedSymbolDetails = {
  [nodes.calculate.id]: {
    label: "calculateTotal",
    signature: "calculateTotal(cart: Cart, region: Region)",
    status: "supported" as const,
    additions: 6,
    deletions: 1,
    diff: [
      { type: "context" as const, number: 28, content: "const subtotal = sumLineItems(cart.items);" },
      { type: "removed" as const, number: 29, content: "const tax = subtotal * region.taxRate;" },
      { type: "added" as const, number: 29, content: "const tax = calculateRegionalTax(subtotal, region);" },
      { type: "added" as const, number: 30, content: "if (cart.coupon?.taxExempt) {" },
      { type: "added" as const, number: 31, content: "  return { subtotal, tax: 0, total: subtotal };" },
      { type: "added" as const, number: 32, content: "}" },
      { type: "context" as const, number: 33, content: "return { subtotal, tax, total: subtotal + tax };" }
    ]
  },
  [nodes.dynamic.id]: {
    label: "loadCouponPolicy",
    signature: "loadCouponPolicy(name: string)",
    status: "unsupported" as const,
    additions: 2,
    deletions: 1,
    diff: [
      { type: "context" as const, number: 21, content: "const adapterName = coupon.policy;" },
      { type: "removed" as const, number: 22, content: "return defaultPolicies[adapterName];" },
      { type: "added" as const, number: 22, content: "const adapter = await import(adapterName);" },
      { type: "added" as const, number: 23, content: "return adapter.resolve(coupon);" }
    ]
  }
} as const;
