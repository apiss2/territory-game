import { describe, expect, it } from "vitest";
import type { ScoredMove, State } from "../src/state.js";
import {
  COLORS,
  CPU,
  CPU_MATCH,
  HUMAN,
  LEVEL_NAMES,
  colorOf,
  findMove,
  fmt,
  freshSelection,
  historyRow,
  nameOf,
  previewInfo,
  resolveFirst,
  relativeSeat,
  resultSummary,
  scoresOf,
  sharesOf,
  toPath,
  toggleAxis,
  toggleCardSelection,
  toggleReciprocal,
  turnLabel,
} from "../src/view-model.js";

function baseState(overrides: Partial<State> = {}): State {
  return {
    rules: { turns: 16 },
    turn: 0,
    current: 0,
    first: 0,
    over: false,
    deckCount: 40,
    hands: [
      [
        { rank: 12, label: "Q", suit: "♠", value: 0 },
        { rank: 2, label: "2", suit: "♥", value: 2 },
        { rank: 3, label: "3", suit: "♦", value: 3 },
      ],
      [],
    ],
    segments: [],
    claims: [],
    scores: [0, 0],
    scoresExact: ["0", "0"],
    legal: [
      { id: 9, i: 2, j: 1, form: 0, sa: 1, sb: 1, label: "y = 3x + 2", x1: -4, y1: -10, x2: 2.6, y2: 10, gain: 0 },
      { id: 8, i: 0, j: 2, form: 0, sa: 1, sb: 1, label: "y = 3", x1: -10, y1: 3, x2: 10, y2: 3, gain: 0 },
      { id: 0, i: 0, j: 1, form: 0, sa: 1, sb: 1, label: "y = 2", x1: -10, y1: 2, x2: 10, y2: 2, gain: 0 },
      { id: 1, i: 1, j: 2, form: 2, sa: -1, sb: 1, label: "x = -2y + 3", x1: -10, y1: 6.5, x2: 10, y2: -3.5, gain: 4 },
    ],
    history: [],
    winner: null,
    ...overrides,
  };
}

describe("view-model", () => {
  it("exposes constants and freshSelection", () => {
    expect(LEVEL_NAMES).toEqual(["弱い", "普通", "強い"]);
    expect(COLORS).toEqual(["#1f56a8", "#b4321a"]);
    expect(freshSelection()).toEqual({ cards: [], form: 0, sa: 1, sb: 1 });
  });

  it("toggles card selection, axis, and reciprocal", () => {
    expect(toggleCardSelection([], 0)).toEqual([0]);
    expect(toggleCardSelection([0], 0)).toEqual([]);
    expect(toggleCardSelection([0], 1)).toEqual([0, 1]);
    expect(toggleCardSelection([0, 1], 2)).toEqual([0, 2]);
    expect(toggleAxis(0)).toBe(2);
    expect(toggleAxis(1)).toBe(2);
    expect(toggleAxis(2)).toBe(0);
    expect(toggleReciprocal(0)).toBe(1);
    expect(toggleReciprocal(2)).toBe(1);
    expect(toggleReciprocal(1)).toBe(0);
  });

  it("formats numbers and svg paths", () => {
    expect(fmt(0)).toBe("0");
    expect(fmt(-0.001)).toBe("0");
    expect(fmt(3.5)).toBe("3.5");
    expect(fmt(8)).toBe("8");
    expect(
      toPath([
        [0, 0],
        [4, 0],
        [0, 4],
      ]),
    ).toBe("M0 0 L4 0 L0 -4 Z");
  });

  it("finds move ignoring sign when card value is 0", () => {
    const st = baseState();
    expect(findMove(st, { cards: [0], form: 0, sa: 1, sb: 1 }, 0)).toBeNull();
    expect(findMove(st, { cards: [0, 1], form: 0, sa: -1, sb: 1 }, 0)?.id).toBe(0);
    expect(findMove(st, { cards: [1, 0], form: 0, sa: 1, sb: -1 }, 0)).toBeNull();
    expect(
      findMove(
        baseState({
          hands: [
            [
              { rank: 2, label: "2", suit: "♠", value: 2 },
              { rank: 12, label: "Q", suit: "♠", value: 0 },
            ],
            [],
          ],
          legal: [
            { id: 5, i: 0, j: 1, form: 0, sa: 1, sb: 1, label: "y = 2x", x1: -5, y1: -10, x2: 5, y2: 10, gain: 0 },
          ],
        }),
        { cards: [0, 1], form: 0, sa: 1, sb: -1 },
        0,
      )?.id,
    ).toBe(5);
    expect(findMove(st, { cards: [1, 2], form: 2, sa: -1, sb: 1 }, 0)?.id).toBe(1);
    expect(findMove(st, { cards: [1, 2], form: 2, sa: 1, sb: 1 }, 0)).toBeNull();
    expect(findMove(st, { cards: [1, 2], form: 2, sa: -1, sb: -1 }, 0)).toBeNull();
    expect(findMove(st, { cards: [1, 2], form: 1, sa: -1, sb: 1 }, 0)).toBeNull();
  });

  it("builds preview info, turn label, result summary, history line, and first player", () => {
    expect(previewInfo(0, null)).toEqual({ text: "カードを2枚選択", cls: "info" });
    expect(previewInfo(2, null)).toEqual({ text: "引けません", cls: "info ng" });
    const mv0: ScoredMove = {
      id: 0,
      i: 0,
      j: 1,
      form: 0,
      sa: 1,
      sb: 1,
      label: "y = 2",
      x1: 0,
      y1: 0,
      x2: 1,
      y2: 1,
      gain: 0,
    };
    const mv1: ScoredMove = { ...mv0, gain: 4.5 };
    expect(previewInfo(2, mv0)).toEqual({ text: "", cls: "info ok" });
    expect(previewInfo(2, mv1)).toEqual({ text: "", cls: "info ok" });

    expect(turnLabel(baseState({ over: true }), CPU_MATCH, false)).toBe("終局");
    expect(turnLabel(baseState({ current: HUMAN }), CPU_MATCH, false)).toBe("あなたの手番");
    expect(turnLabel(baseState({ current: CPU }), CPU_MATCH, true)).toBe("CPU が考えています…");
    expect(turnLabel(baseState({ current: CPU }), CPU_MATCH, false)).toBe("CPU の手番");

    expect(resultSummary(baseState({ over: true, winner: HUMAN, scores: [10, 2] }), CPU_MATCH)).toEqual({
      text: "あなたの勝ち（10 - 2）",
      cls: "result win",
    });
    expect(resultSummary(baseState({ over: true, winner: CPU, scores: [2, 10] }), CPU_MATCH)).toEqual({
      text: "CPU の勝ち（2 - 10）",
      cls: "result lose",
    });
    expect(resultSummary(baseState({ over: true, winner: -1, scores: [5, 5] }), CPU_MATCH)).toEqual({
      text: "引き分け（5 - 5）",
      cls: "result draw",
    });

    const pass = { label: null, cards: "", gain: "" };
    expect(historyRow({ type: "pass", player: HUMAN }, CPU_MATCH)).toEqual({ who: "あなた", ...pass });
    expect(historyRow({ type: "pass", player: CPU }, CPU_MATCH)).toEqual({ who: "CPU", ...pass });
    expect(
      historyRow({ type: "play", player: HUMAN, label: "y = x", cards: ["♠A", "♥Q"], gained: 0 }, CPU_MATCH),
    ).toEqual({ who: "あなた", label: "y = x", cards: "♠A ♥Q", gain: "" });
    expect(
      historyRow({ type: "play", player: CPU, label: "y = -x", cards: ["♦A", "♣K"], gained: 8 }, CPU_MATCH),
    ).toEqual({ who: "CPU", label: "y = -x", cards: "♦A ♣K", gain: "+8" });

    expect(resolveFirst("me", 0.9)).toBe(HUMAN);
    expect(resolveFirst("cpu", 0.1)).toBe(CPU);
    expect(resolveFirst("random", 0.49)).toBe(HUMAN);
    expect(resolveFirst("random", 0.5)).toBe(CPU);
  });

  it("shows everything from the viewpoint of the given seat", () => {
    const second = { seat: 1, opponent: "相手" } as const;
    expect([relativeSeat(0, second), relativeSeat(1, second)]).toEqual([1, 0]);
    expect([colorOf(0, second), colorOf(1, second)]).toEqual([COLORS[1], COLORS[0]]);
    expect([nameOf(0, second), nameOf(1, second)]).toEqual(["相手", "あなた"]);
    expect(scoresOf(baseState({ scores: [3, 7] }), second)).toEqual([7, 3]);
    expect(sharesOf(baseState({ scores: [0, 400] }), second)).toEqual(["100.00%", "0.00%"]);
    expect(sharesOf(baseState({ scores: [100, 1] }), CPU_MATCH)).toEqual(["25.00%", "0.25%"]);
    expect(turnLabel(baseState({ current: 0 }), second, false)).toBe("相手の手番");
    expect(turnLabel(baseState({ current: 0 }), second, true)).toBe("相手が考えています…");
    expect(turnLabel(baseState({ current: 1 }), second, true)).toBe("あなたの手番");
    const fin = (winner: 0 | 1) => resultSummary(baseState({ over: true, winner, scores: [3, 7] }), second);
    expect(fin(1)).toEqual({ text: "あなたの勝ち（7 - 3）", cls: "result win" });
    expect(fin(0)).toEqual({ text: "相手の勝ち（7 - 3）", cls: "result lose" });
    expect(historyRow({ type: "pass", player: 0 }, second).who).toBe("相手");
    const st = baseState();
    const mirrored = baseState({ hands: [[], st.hands[0]] });
    expect(findMove(mirrored, { cards: [0, 1], form: 0, sa: 1, sb: 1 }, 1)?.id).toBe(0);
  });
});
