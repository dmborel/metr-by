#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT_DIR/.env"
  set +a
fi

export WORKER_URL="${WORKER_URL:-https://metr-by-worker.ocean8cde.workers.dev}"
export WAREHOUSE_SINK="${WAREHOUSE_SINK:-local}"

if [ -z "${INTERNAL_INGEST_TOKEN:-}" ] || [ "${INTERNAL_INGEST_TOKEN}" = "local-dev-token" ]; then
  echo "Error: INTERNAL_INGEST_TOKEN is not set to your production token in .env." >&2
  echo "Add INTERNAL_INGEST_TOKEN=<prod-token> to /workspaces/metr-by/.env and re-run." >&2
  exit 1
fi

MODE="full"
EXTRA_ARGS=()
for arg in "$@"; do
  if [[ "$arg" == --mode=* ]]; then
    MODE="${arg#--mode=}"
  else
    EXTRA_ARGS+=("$arg")
  fi
done

echo "[collect-kufar-prod] target=${WORKER_URL} mode=${MODE} sink=${WAREHOUSE_SINK}"
exec npm run collect --workspace=@metr-by/collector -- \
  --mode="$MODE" \
  --source=kufar \
  --skip-images \
  --skip-ai \
  "${EXTRA_ARGS[@]}"
