#!/bin/sh
# Compiles the agent sidecar into a single executable for Tauri's externalBin.
# Tauri expects the file name to end with the Rust target triple.
set -eu
cd "$(dirname "$0")/.."
TARGET="${1:-$(rustc -vV | sed -n 's/^host: //p')}"
case "$TARGET" in
  aarch64-apple-darwin) BUN_TARGET=bun-darwin-arm64 ;;
  x86_64-apple-darwin) BUN_TARGET=bun-darwin-x64 ;;
  *) echo "unsupported target: $TARGET" >&2; exit 1 ;;
esac
OUT="../../apps/desktop/src-tauri/binaries/mac-agent-sidecar-$TARGET"
mkdir -p "$(dirname "$OUT")"
bun build src/main.ts --compile --minify --target "$BUN_TARGET" --outfile "$OUT"
echo "built $OUT"
