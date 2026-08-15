#!/usr/bin/env bash
set -euo pipefail

API_URL="${PATCHPROOF_API_URL:-http://127.0.0.1:3001}"
request_file="$(mktemp)"
response_file="$(mktemp)"
trap 'rm -f "$request_file" "$response_file"' EXIT

node >"$request_file" <<'NODE'
const request = {
  repositoryPath: "/app/fixtures/checkout-webhook-service",
  revision: "demo-pricing-rounding",
  maxDepth: 4,
  contextTokenBudget: 12000,
  unifiedDiff: [
    "diff --git a/src/checkout/pricing.ts b/src/checkout/pricing.ts",
    "--- a/src/checkout/pricing.ts",
    "+++ b/src/checkout/pricing.ts",
    "@@ -20,1 +20,1 @@",
    "-  return discounted + Math.round(discounted * taxRate);",
    "+  return discounted + Math.ceil(discounted * taxRate);",
  ].join("\n"),
};
process.stdout.write(JSON.stringify(request));
NODE

curl --fail-with-body --silent --show-error \
  "$API_URL/patches/analyze" \
  -H "Content-Type: application/json" \
  --data-binary "@$request_file" >"$response_file"

node - "$response_file" <<'NODE'
const fs = require("node:fs");
const response = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (!response.analysisId) throw new Error("analysisId is missing");
if (!response.changedSymbols?.length) throw new Error("no changed symbols returned");
if (!response.context?.length) throw new Error("no context obligations returned");
if (!response.tests?.length) throw new Error("no test obligations returned");
if (!response.metrics?.graphNodeCount || !response.metrics?.graphEdgeCount) {
  throw new Error("graph metrics are missing");
}
console.log(
  `PatchProof live analysis passed: ${response.context.length} context obligations, `
  + `${response.tests.length} tests, ${response.metrics.graphNodeCount} nodes, `
  + `${response.metrics.graphEdgeCount} edges.`,
);
NODE
