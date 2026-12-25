# 1次関数陣取りゲーム

2人が交互に一次関数の直線を引き、自分の直線だけで囲んだ領域の面積を競うゲームです。ルールは [docs/rules.md](docs/rules.md) を参照してください。

## ローカルで遊ぶ

```sh
rustup target add wasm32-unknown-unknown
(cd web && npm install)
./scripts/build-wasm.sh
python3 -m http.server -d web 8000
```

`http://localhost:8000` を開くとタイトル画面が表示されます。

1. 「CPU 対戦」または「対人戦」を選びます。
2. 「数強モード」（補助線なし）または「数弱モード」（補助線あり）を選びます。数弱モードでは、選んだカードで引ける線が盤面に表示されます。
3. CPU 対戦では、CPU の強さと先攻を選び、「対局を始める」を押します。

対局が終わると結果が表示されます。「再戦」は同じ設定で次の対局を始めます。「対局を振り返る」は結果を閉じ、「結果を見る」で再び表示します。「タイトルへ戻る」はタイトル画面に戻ります。

対局中は「タイトルへ」でいつでも対局をやめられます。

### 対人戦

`./scripts/build-wasm.sh` の実行後、別のターミナルで対人戦サーバを起動します。

```sh
cd server
npm install
npm run dev
```

1. タイトル画面で「対人戦」を選び、「対戦相手を探す」を押します。
2. レートの近い相手が見つかると対局が始まります。待つほど対象のレート幅が広がります。1台で試すときは、通常のウィンドウとシークレットウィンドウで開きます。
3. 1手の持ち時間は60秒です。時間切れ、投了、30秒を超える切断は負けになります。
4. 対局中にページを再読み込みしたときは、もう一度「対戦相手を探す」を押すと、選んだモードにかかわらず同じ対局に戻ります。
5. 対局中に「タイトルへ」を押して確認に応じると、投了になります。
6. 結果画面の「再戦」は、同じモードで新しい相手を探します。

数強モードと数弱モードは別の部門です。同じ部門の相手とだけ対局し、レートも部門ごとに分かれます。レートはブラウザごとに保存されます。接続先のサーバは `web/index.html` の `<meta name="tg-server">` で指定します。

## コマンド

```sh
cargo test --release
cargo run --release -p tg-cli -- selfplay 20 2 1
node tests/ui/run.mjs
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
