#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${PATCHPROOF_HYDRADB_DATA_DIR:-"$ROOT_DIR/hydradb-data"}"
TOKEN_FILE="${HYDRADB_TOKEN_FILE:-"$DATA_DIR/auth-token"}"
ADMIN_URL="${HYDRADB_ADMIN_URL:-http://127.0.0.1:9090}"
HTTP_URL="${HYDRADB_HTTP_URL:-http://127.0.0.1:8443}"
GRAPH_ID="${HYDRADB_GRAPH_ID:-default}"
NAMESPACE="${HYDRADB_GRAPH_NAMESPACE:-default}"
CELL_ID="${HYDRADB_CELL_ID:-cell-0}"

command -v curl >/dev/null 2>&1 || {
  printf 'error: curl is required\n' >&2
  exit 1
}

if [[ -n "${HYDRADB_PASSWORD:-}" ]]; then
  token="$HYDRADB_PASSWORD"
elif [[ -r "$TOKEN_FILE" ]]; then
  token="$(tr -d '\r\n' < "$TOKEN_FILE")"
else
  printf 'error: no token found; run infra/bootstrap-hydradb.sh first\n' >&2
  exit 1
fi

printf 'Waiting for HydraDB readiness'
ready=0
for _ in $(seq 1 "${HYDRADB_READY_ATTEMPTS:-60}"); do
  if curl --fail --silent --show-error --max-time 2 "$ADMIN_URL/readyz" >/dev/null 2>&1; then
    ready=1
    break
  fi
  printf '.'
  sleep 1
done
printf '\n'

if [[ "$ready" -ne 1 ]]; then
  printf 'error: HydraDB did not become ready at %s/readyz\n' "$ADMIN_URL" >&2
  exit 1
fi

smoke_id="$(date +%s)"
linked_id="$((smoke_id + 1))"
query_url="$HTTP_URL/v1/graphs/$GRAPH_ID/query"

request() {
  local query="$1"
  curl --fail-with-body --silent --show-error "$query_url" \
    -H "Authorization: Bearer $token" \
    -H "X-Graph-Namespace: $NAMESPACE" \
    -H 'Content-Type: application/json' \
    --data "$(printf '{"cell_id":"%s","query":"%s"}' "$CELL_ID" "$query")"
}

request "CREATE (a:PatchDocketSmoke {id: $smoke_id})-[:SMOKE_LINK]->(b:PatchDocketSmoke {id: $linked_id})" >/dev/null
response="$(request "MATCH (a:PatchDocketSmoke {id: $smoke_id})-[:SMOKE_LINK]->(b) RETURN b.id AS id")"

if ! printf '%s' "$response" | grep -Eq "\"value\"[[:space:]]*:[[:space:]]*$linked_id"; then
  printf 'error: write/read round trip did not return id %s\nresponse: %s\n' "$linked_id" "$response" >&2
  exit 1
fi

request "MATCH (a:PatchDocketSmoke {id: $smoke_id})-[r:SMOKE_LINK]->(b:PatchDocketSmoke {id: $linked_id}) DELETE r" >/dev/null
request "MATCH (n:PatchDocketSmoke {id: $smoke_id}) DELETE n" >/dev/null
request "MATCH (n:PatchDocketSmoke {id: $linked_id}) DELETE n" >/dev/null
printf 'HydraDB readiness and write/read smoke test passed (id=%s).\n' "$smoke_id"
