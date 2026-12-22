#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "Starting ALDER local API on http://127.0.0.1:8765 ..."
uv run uvicorn apps.api.main:app --reload --host 127.0.0.1 --port 8765 &
API_PID=$!

cleanup() {
  kill "$API_PID" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

echo "Starting ALDER local Web workbench on http://127.0.0.1:5173 ..."
npm --prefix apps/web run dev
