# エンジン API 仕様

ブラウザ（WASM）と CLI（`tg bridge`）は、同じ `tg-engine` の関数を呼び、同じ JSON を返します。

## WASM の export

wasm-bindgen は使いません。数値だけをやり取りし、結果の JSON は WASM のメモリ上のバッファに書きます。

| 関数 | 引数 | 戻り値 |
|---|---|---|
| `tg_new(seed_lo, seed_hi, first, edges)` | すべて u32。`first` は先攻（0 または 1）、`edges` は盤端を辺に数えるか（0/1） | 出力 JSON のバイト長 |
| `tg_state()` | なし | 同上 |
| `tg_play(id)` | `state.legal[k].id` | 同上 |
| `tg_cpu(level)` | 0 = 弱い, 1 = 普通, 2 = 強い。現在の手番を CPU が指す | 同上 |
| `tg_out_ptr()` | なし | 直前の出力バッファの先頭アドレス |

JS 側の読み方:

```ts
const len = exports.tg_state();
const bytes = new Uint8Array(exports.memory.buffer, exports.tg_out_ptr(), len);
const state = JSON.parse(new TextDecoder().decode(bytes));
```

エラー時は `{"error": "..."}` を返します。

## CLI ブリッジ

`cargo run --release -p tg-cli -- bridge` を起動し、標準入力に1行ずつコマンドを送ると、1行の JSON で応答します。

```
new <seed> <first> <edges>
state
play <id>
cpu <level>
```

## State JSON

```jsonc
{
  "rules": { "edgesCount": false, "turns": 16 },
  "turn": 3,              // 0 始まり。パスも1ターンに数える
  "current": 1,           // 現在の手番のプレイヤー（0 / 1）
  "first": 0,             // 先攻のプレイヤー
  "over": false,
  "opening": false,       // true のとき、合法手はすべて象限つき（先攻の初手）
  "deckCount": 38,
  "hands": [              // 両者の手札。CPU 側を隠すのは UI の責任
    [{ "rank": 1, "label": "A", "suit": "♠", "value": 1 }, ...],
    [...]
  ],
  "segments": [           // 引かれた線分（盤面 [-10,10] でクリップ済み）
    { "owner": 0, "x1": -1.875, "y1": -10, "x2": 0.625, "y2": 10, "label": "y = 8x + 5", "turn": 0 }
  ],
  "claims": [             // 獲得した領域。rings[0] が外周、残りが穴。fill-rule は evenodd で描く
    { "owner": 0, "area": 8, "areaExact": "8", "turn": 4, "rings": [[[0,0],[4,0],[0,4]]] }
  ],
  "scores": [8, 0],
  "scoresExact": ["8", "0"],
  "legal": [              // 現在の手番の合法手
    {
      "id": 0,            // play に渡す値
      "i": 0, "j": 1,     // 手札の i 番目を係数 a、j 番目を係数 b に使う
      "form": 0,          // 0: y=±ax±b, 1: y=±(1/a)x±b, 2: x=±ay±b
      "sa": 1, "sb": -1,  // a, b の符号
      "quadrant": null,   // 初手のみ 0..3（第1〜第4象限）
      "label": "y = 2x - 2",
      "x1": ..., "y1": ..., "x2": ..., "y2": ...,  // 引いたときの線分
      "gain": 0           // この手で獲得できる面積
    }
  ],
  "history": [
    { "type": "play", "player": 0, "label": "y = 2x + 2", "cards": ["♠2", "♥2"], "gained": 0 },
    { "type": "pass", "player": 1 }
  ],
  "winner": null          // 終局後: 0 / 1 / -1（引き分け）
}
```

### legal の重複除去

係数の値が 0 のときは、符号を変えても同じ直線になります。この場合は `sa`（または `sb`）が +1 のものだけが含まれます。UI で手を選ぶときは、値が 0 のカードの符号を無視して照合してください。

逆数形（form = 1）で係数 a が 0 になる組み合わせは、`legal` に含まれません。
