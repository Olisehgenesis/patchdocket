#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${PATCHPROOF_HYDRADB_DATA_DIR:-"$ROOT_DIR/hydradb-data"}"
TOKEN_FILE="$DATA_DIR/auth-token"
COMPOSE_ENV="$DATA_DIR/compose.env"

command -v id >/dev/null 2>&1 || {
  printf 'error: id is required\n' >&2
  exit 1
}

mkdir -p "$DATA_DIR/store" "$DATA_DIR/cache"

if [[ -n "${HYDRADB_PASSWORD:-}" ]]; then
  token="$HYDRADB_PASSWORD"
elif [[ -f "$TOKEN_FILE" ]]; then
  token="$(tr -d '\r\n' < "$TOKEN_FILE")"
elif command -v openssl >/dev/null 2>&1; then
  token="$(openssl rand -hex 32)"
else
  printf 'error: openssl is required to generate a token; alternatively set HYDRADB_PASSWORD\n' >&2
  exit 1
fi

if [[ ${#token} -lt 32 ]]; then
  printf 'error: HYDRADB_PASSWORD must contain at least 32 characters\n' >&2
  exit 1
fi

umask 077
printf '%s\n' "$token" > "$TOKEN_FILE"
cat > "$COMPOSE_ENV" <<EOF
HYDRADB_UID=$(id -u)
HYDRADB_GID=$(id -g)
HYDRADB_PASSWORD=$token
HYDRADB_DATA_DIR=$DATA_DIR
EOF

printf 'HydraDB runtime initialized in %s\n' "$DATA_DIR"
printf 'Use: docker compose --env-file %s up -d hydradb\n' "$COMPOSE_ENV"
