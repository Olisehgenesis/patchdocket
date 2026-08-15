#!/usr/bin/env bash
set -euo pipefail

API_URL="${PATCHDOCKET_API_URL:-http://127.0.0.1:3001}"
request_file="$(mktemp)"
response_file="$(mktemp)"
pack_file="$(mktemp)"
pack_headers="$(mktemp)"
trap 'rm -f "$request_file" "$response_file" "$pack_file" "$pack_headers"' EXIT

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
  "$API_URL/v1/context-pack" \
  -H "Content-Type: application/json" \
  --dump-header "$pack_headers" \
  --data-binary "@$request_file" >"$pack_file"

node - "$pack_file" "$pack_headers" <<'NODE'
const fs = require("node:fs");
const pack = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const headers = fs.readFileSync(process.argv[3], "utf8");
if (!/^[a-f0-9]{64}$/.test(pack.packHash ?? "")) {
  throw new Error("context-pack hash is missing");
}
if (!headers.toLowerCase().includes(`etag: "sha256-${pack.packHash}"`)) {
  throw new Error("context-pack ETag does not match its hash");
}
if (!pack.changedSymbols?.length) throw new Error("context pack has no changed symbols");
if (!pack.snippets?.length) throw new Error("context pack has no source snippets");
if (!pack.evidencePaths?.length) throw new Error("context pack has no evidence paths");
console.log(
  `PatchDocket context pack passed: ${pack.snippets.length} snippets, `
  + `${pack.evidencePaths.length} evidence paths, hash ${pack.packHash.slice(0, 12)}...`,
);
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
  `PatchDocket live analysis passed: ${response.context.length} context obligations, `
  + `${response.tests.length} tests, ${response.metrics.graphNodeCount} nodes, `
  + `${response.metrics.graphEdgeCount} edges.`,
);
NODE
