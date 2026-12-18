# エンジン API 仕様

## WASM の export

| 関数                              | 引数                                                  | 戻り値                           |
| --------------------------------- | ----------------------------------------------------- | -------------------------------- |
| `tg_new(seed_lo, seed_hi, first)` | すべて u32。`first` は先攻（0 または 1）              | 出力 JSON のバイト長             |
| `tg_state()`                      | なし                                                  | 同上                             |
| `tg_play(id)`                     | `state.legal[k].id`                                   | 同上                             |
| `tg_cpu(level)`                   | 0 = 弱い, 1 = 普通, 2 = 強い。現在の手番を CPU が指す | 同上                             |
| `tg_out_ptr()`                    | なし                                                  | 直前の出力バッファの先頭アドレス |

読み取り例:

```ts
const len = exports.tg_state();
const bytes = new Uint8Array(exports.memory.buffer, exports.tg_out_ptr(), len);
const state = JSON.parse(new TextDecoder().decode(bytes));
```

エラー時は `{"error": "..."}` を返します。

## CLI ブリッジ

`cargo run --release -p tg-cli -- bridge` を起動し、標準入力に1行ずつコマンドを送ると、1行の JSON で応答します。

```
new <seed> <first>
state
play <id>
cpu <level>
quit
```

## State JSON

```jsonc
{
  "rules": { "turns": 16 },
  "turn": 3,
  "current": 1,
  "first": 0,
  "over": false,
  "deckCount": 38,
  "hands": [
    [{ "rank": 1, "label": "A", "suit": "♠", "value": 1 }, ...],
    [...]
  ],
  "segments": [
    { "owner": 0, "x1": -1.875, "y1": -10, "x2": 0.625, "y2": 10, "label": "y = 8x + 5", "turn": 0 }
  ],
  "claims": [
    { "owner": 0, "area": 8, "areaExact": "8", "turn": 4, "rings": [[[0,0],[4,0],[0,4]]] }
  ],
  "scores": [8, 0],
  "scoresExact": ["8", "0"],
  "legal": [
    {
      "id": 0,
      "i": 0, "j": 1,
      "form": 0,
      "sa": 1, "sb": -1,
      "label": "y = 2x - 2",
      "x1": -4, "y1": -10, "x2": 6, "y2": 10,
      "gain": 0
    }
  ],
  "history": [
    { "type": "play", "player": 0, "label": "y = 2x + 2", "cards": ["♠2", "♥2"], "gained": 0 },
    { "type": "pass", "player": 1 }
  ],
  "winner": null
}
```

### legal の仕様

- 係数の値が 0 のときは、符号を変えた重複を含めず `sa`（または `sb`）が `+1` の手のみが含まれます。
- 逆数形（`form = 1`）で係数 `a` が 0 になる組み合わせは含まれません。
