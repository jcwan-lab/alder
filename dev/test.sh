#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if command -v uv >/dev/null 2>&1 && [[ -d .venv ]]; then
  uv run pytest -v "$@"
else
  pytest -v "$@"
fi
