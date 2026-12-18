# 1次関数陣取りゲーム

2人が交互に一次関数の直線を引き、自分の直線だけで囲んだ領域の面積を競うゲームです。ルールは [docs/rules.md](docs/rules.md) を参照してください。

## ローカルで遊ぶ

```sh
rustup target add wasm32-unknown-unknown
(cd web && npm install)
./scripts/build-wasm.sh
python3 -m http.server -d web 8000
```

`http://localhost:8000` を開くとブラウザで遊べます。

## コマンド

```sh
cargo test --release
cargo run --release -p tg-cli -- selfplay 20 2 1
cargo build --release -p tg-cli && node tests/ui/run.mjs
cd web && npm run test:coverage
cd web && npm run test:mutation
cd web && npm run format
pre-commit run --all-files
```

エンジン API の仕様は [docs/engine-api.md](docs/engine-api.md) を参照してください。
