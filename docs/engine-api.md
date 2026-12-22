# エンジン API 仕様

## WASM の export

| 関数                                    | 引数                                                     | 戻り値                            |
| --------------------------------------- | -------------------------------------------------------- | --------------------------------- |
| `tg_new(seed_lo, seed_hi, first)`       | すべて u32。`first` は先攻（0 または 1）                 | 出力 JSON のバイト長              |
| `tg_state()`                            | なし                                                     | 同上                              |
| `tg_play(id)`                           | `state.legal[k].id`                                      | 同上                              |
| `tg_cpu(level)`                         | 0 = 弱い, 1 = 普通, 2 = 強い。現在の手番を CPU が指す    | 同上                              |
| `tg_state_for(viewer)`                  | 席番号（0 または 1）                                     | 視点付き State のバイト長         |
| `tg_play_as(player, expected_turn, id)` | 送信者の席番号、想定するターン番号、`legal[k].id`        | 着手後の視点付き State のバイト長 |
| `tg_export()`                           | なし                                                     | `{"snapshot": "..."}` のバイト長  |
| `tg_in_ptr(len)`                        | 入力のバイト長                                           | 入力バッファの先頭アドレス        |
| `tg_import(len)`                        | `tg_in_ptr` に書き込んだスナップショット文字列のバイト長 | `{"snapshot": "..."}` のバイト長  |
| `tg_out_ptr()`                          | なし                                                     | 直前の出力バッファの先頭アドレス  |

読み取り例:

```ts
const len = exports.tg_state();
const bytes = new Uint8Array(exports.memory.buffer, exports.tg_out_ptr(), len);
const state = JSON.parse(new TextDecoder().decode(bytes));
```

エラー時は `{"error": "..."}` を返します。`tg_state_for`、`tg_play_as`、`tg_import` のエラーは次のいずれかです。局面は変化しません。

| error           | 条件                                   |
| --------------- | -------------------------------------- |
| `bad_player`    | 席番号が 0 でも 1 でもない             |
| `game_over`     | 終局している                           |
| `stale_turn`    | `expected_turn` が現在のターンと異なる |
| `not_your_turn` | `player` が現在の手番ではない          |
| `illegal_move`  | `id` が合法手に存在しない              |
| `bad_snapshot`  | スナップショットを復元できない         |

スナップショットには両者の手札と山札を復元できる情報が含まれます。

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

### 視点付き State

`tg_state_for` と `tg_play_as` は、`hands` の代わりに次のフィールドを持つ State を返します。`legal` の要素に `gain` は含まれず、自分の手番でないときは空配列です。

```jsonc
{
  "viewer": 1,
  "hand": [{ "rank": 1, "label": "A", "suit": "♠", "value": 1 }, ...],
  "oppHandCount": 6
}
```

### legal の仕様

- 係数の値が 0 のときは、符号を変えた重複を含めず `sa`（または `sb`）が `+1` の手のみが含まれます。
- 逆数形（`form = 1`）で係数 `a` が 0 になる組み合わせは含まれません。
