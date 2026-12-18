#!/usr/bin/env bash
# WASM ビルド手順。事前に次のコマンドで wasm32 ターゲットを追加しておくこと:
#   rustup target add wasm32-unknown-unknown
set -euo pipefail
cd "$(dirname "$0")/.."

cargo build -p tg-wasm --release --target wasm32-unknown-unknown

mkdir -p web/pkg
cp target/wasm32-unknown-unknown/release/tg_wasm.wasm web/pkg/

# TypeScript のビルド（npx があればローカルの typescript、なければグローバルの tsc）
cd web
if command -v npx >/dev/null 2>&1; then
  npx tsc -p .
else
  tsc -p .
fi
echo "ビルド完了: web/dist, web/pkg"
