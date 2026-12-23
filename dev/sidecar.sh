#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
target="$(rustc -vV | awk '/^host:/ {print $2}')"
test -n "$target"
out=apps/web/src-tauri/binaries
mkdir -p "$out"
export PYINSTALLER_CONFIG_DIR="$PWD/.build/cache"
uv run --locked --group desktop pyinstaller \
  --onefile --noconfirm --log-level WARN --paths . \
  --name "alder-sidecar-$target" --distpath "$out" \
  --specpath .build --workpath .build/work apps/sidecar/__main__.py
