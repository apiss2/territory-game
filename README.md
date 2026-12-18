# 1次関数陣取りゲーム

2人が交互に一次関数の直線を引き、自分の直線だけで囲んだ領域の面積を競うゲームです。ルールは [docs/rules.md](docs/rules.md) を参照してください。

ゲームのロジック（ルール判定・面積計算・CPU）は Rust で書いて WASM にし、ブラウザで動かします。後で作る対人戦サーバ（Cloudflare Workers + Durable Objects）でも、同じ WASM を判定に使う想定です。

## 構成

```
crates/
  core/    ルール・厳密有理数・幾何・閉領域の列挙（外部 crate なし）
  ai/      CPU（弱い / 普通 / 強い）
  engine/  セッション管理と JSON API（WASM と CLI で共有）
  wasm/    extern "C" の WASM バインディング（wasm-bindgen 不要）
  cli/     tg コマンド（自己対戦、UI テスト用ブリッジ）
web/       TypeScript + SVG のフロントエンド（フレームワークなし）
tests/ui/  Playwright の UI テスト（ネイティブの tg bridge を使う）
docs/      ルール、ルールの解釈、エンジン API 仕様
```

## ローカルで遊ぶ

```sh
rustup target add wasm32-unknown-unknown
(cd web && npm install)      # typescript だけ
./scripts/build-wasm.sh
python3 -m http.server -d web 8000
# http://localhost:8000 を開く
```

## 開発

```sh
cargo test --release                      # コアと CPU のテスト
cargo run --release -p tg-cli -- selfplay 20 2 1   # 強い vs 普通を20局（先後入れ替え）
cargo build --release -p tg-cli && node tests/ui/run.mjs   # UI テスト（Playwright が必要）
```

`selfplay` の参考値（ネイティブ、20局）:

| 対戦 | 勝敗 | 平均面積 | 思考時間（強い側） |
|---|---|---|---|
| 普通 vs 弱い | 12 - 8 | 36.9 - 26.7 | - |
| 強い vs 普通 | 18 - 2 | 59.6 - 30.8 | 平均 0.28 秒、最大 2.2 秒 |

## 設計メモ

- 直線はすべて整数係数 `a x + b y = c` に正規化します。交点と面積は i128 の有理数で厳密に計算するので、3本が1点で交わる場合や盤面の角を通る場合でも判定がずれません。
- 閉領域は、線分の交点で平面グラフを作り、行き止まりの辺を取り除いてから、half-edge をたどって列挙します（`crates/core/src/arrangement.rs`）。
- CPU は相手の手札を見ません。「強い」は、相手の手札と山札を見えないカードから作り直した局面（determinization）で、相手の最善応手と自分の次の手を見積もります。
- ルールの解釈は [docs/rules-decisions.md](docs/rules-decisions.md) に、エンジン API は [docs/engine-api.md](docs/engine-api.md) にまとめています。

## 今後

- 「強い」の思考を Web Worker に移し、思考中も UI が固まらないようにする
- 対人戦: `server/` に Workers + Durable Objects（TS）を追加し、判定に同じ WASM を使う。レーティングは Glicko-2 を想定
