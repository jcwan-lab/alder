#!/usr/bin/env bash
# Bundled macOS OAuth helper. No npm lifecycle scripts or global installation.
set -euo pipefail
cd "$(dirname "$0")/.."
version=1.0.102
case "$(uname -sm)" in
  "Darwin arm64") arch=arm64; digest=617b9463383cf9b66ec45f5c9b14c4b5a159481083b7e081cc9e38ce2e5e61e9 ;;
  "Darwin x86_64") arch=amd64; digest=440860ca07e4fecbe0e236b5b02dd3348156dd8294bf87c8b0b85fbc31fe1382 ;;
  *) echo "Feishu personal login currently targets macOS." >&2; exit 1 ;;
esac
out=apps/web/src-tauri/feishu-cli
archive="lark-cli-$version-darwin-$arch.tar.gz"
mkdir -p .build/feishu-cli
file=".build/feishu-cli/$archive"
if ! test -f "$file"; then
  curl --fail --location --proto '=https' --retry 2 \
    "https://github.com/larksuite/cli/releases/download/v$version/$archive" -o "$file.part"
  mv "$file.part" "$file"
fi
printf '%s  %s\n' "$digest" "$file" | shasum -a 256 -c -
tar -xzf "$file" -C "$out" lark-cli
chmod 755 "$out/lark-cli"
