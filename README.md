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

### 対人戦

`./scripts/build-wasm.sh` の実行後、別のターミナルで対人戦サーバを起動します。

```sh
cd server
npm install
npm run dev
```

1. 設定の「モード」で「対人戦」を選び、「対戦相手を探す」を押します。
2. レートの近い相手が見つかると対局が始まります。待つほど対象のレート幅が広がります。1台で試すときは、通常のウィンドウとシークレットウィンドウで開きます。
3. 1手の持ち時間は60秒です。時間切れ、投了、30秒を超える切断は負けになります。
4. 対局中にページを再読み込みしたときは、もう一度「対戦相手を探す」を押すと、補助輪の設定にかかわらず同じ対局に戻ります。

「補助輪」のありとなしは別の部門です。同じ部門の相手とだけ対局し、レートも部門ごとに分かれます。レートはブラウザごとに保存されます。接続先のサーバは `web/index.html` の `<meta name="tg-server">` で指定します。

## コマンド

```sh
cargo test --release
cargo run --release -p tg-cli -- selfplay 20 2 1
cargo build --release -p tg-cli && node tests/ui/run.mjs
cd web && npm run test:coverage
cd web && npm run test:mutation
cd web && npm run format
cd server && npm run typecheck
cd server && npm run test:coverage
node tests/e2e/run.mjs
node tests/ui/layout.mjs
node scripts/check-ui-style.mjs web/style.css web/index.html web/src/*.ts
pre-commit run --all-files
```

エンジン API の仕様は [docs/engine-api.md](docs/engine-api.md)、対人戦サーバの仕様は [docs/server-api.md](docs/server-api.md) を参照してください。
