#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

cargo build -p tg-wasm --release --target wasm32-unknown-unknown

rm -rf web/dist web/pkg
mkdir -p web/pkg
cp target/wasm32-unknown-unknown/release/tg_wasm.wasm web/pkg/

cd web
npx tsc -p .
echo "ビルド完了: web/dist, web/pkg"
