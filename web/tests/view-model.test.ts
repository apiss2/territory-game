import { describe, expect, it } from "vitest";
import type { State } from "../src/state.js";
import {
  COLORS,
  CPU,
  CPU_MATCH,
  HUMAN,
  LEVEL_NAMES,
  Perspective,
  Selection,
  firstSeat,
  fmt,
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

type Choice = Pick<Selection, "cards" | "form" | "sa" | "sb">;

function find(st: State, choice: Choice, seat: 0 | 1) {
  return Object.assign(new Selection(), choice).findMove(st, seat);
}

describe("view-model", () => {
  it("exposes constants and an empty selection", () => {
    expect(LEVEL_NAMES).toEqual(["弱い", "普通", "強い"]);
    expect(COLORS).toEqual(["#1f56a8", "#b4321a"]);
    expect(new Selection()).toEqual({ cards: [], form: 0, sa: 1, sb: 1 });
  });

  it("toggles card selection and form", () => {
    const selection = new Selection();
    const picked = [0, 0, 0, 1, 2, 0].map((idx) => {
      selection.toggleCard(idx);
      return selection.cards;
    });
    expect(picked).toEqual([[0], [], [0], [0, 1], [0, 2], [2]]);
    const forms = ([2, 2, 1, 2, 1, 1] as const).map((form) => {
      selection.toggleForm(form);
      return selection.form;
    });
    expect(forms).toEqual([2, 0, 1, 2, 1, 0]);
  });

  it("formats numbers", () => {
    expect(fmt(0)).toBe("0");
    expect(fmt(-0.001)).toBe("0");
    expect(fmt(3.5)).toBe("3.5");
    expect(fmt(8)).toBe("8");
  });

  it("finds move ignoring sign when card value is 0", () => {
    const st = baseState();
    expect(find(st, { cards: [0], form: 0, sa: 1, sb: 1 }, 0)).toBeNull();
    expect(find(st, { cards: [0, 1], form: 0, sa: -1, sb: 1 }, 0)?.id).toBe(0);
    expect(find(st, { cards: [1, 0], form: 0, sa: 1, sb: -1 }, 0)).toBeNull();
    expect(
      find(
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
    expect(find(st, { cards: [1, 2], form: 2, sa: -1, sb: 1 }, 0)?.id).toBe(1);
    expect(find(st, { cards: [1, 2], form: 2, sa: 1, sb: 1 }, 0)).toBeNull();
    expect(find(st, { cards: [1, 2], form: 2, sa: -1, sb: -1 }, 0)).toBeNull();
    expect(find(st, { cards: [1, 2], form: 1, sa: -1, sb: 1 }, 0)).toBeNull();
  });

  it("builds preview info, turn label, result summary, history line, and first player", () => {
    const [move] = baseState().legal;
    const picked = Object.assign(new Selection(), { cards: [0, 1] });
    expect(new Selection().preview(null)).toEqual({ text: "カードを2枚選択", cls: "info" });
    expect(picked.preview(null)).toEqual({ text: "引けません", cls: "info ng" });
    expect(picked.preview(move)).toEqual({ text: "", cls: "info ok" });

    expect(CPU_MATCH.turnLabel(baseState({ over: true }), false)).toBe("終局");
    expect(CPU_MATCH.turnLabel(baseState({ current: HUMAN }), false)).toBe("あなたの手番");
    expect(CPU_MATCH.turnLabel(baseState({ current: CPU }), true)).toBe("CPU が考えています…");
    expect(CPU_MATCH.turnLabel(baseState({ current: CPU }), false)).toBe("CPU の手番");

    const sides = (mine: [string, string], theirs: [string, string], opponent = "CPU") => [
      { name: "あなた", area: mine[0], share: mine[1] },
      { name: opponent, area: theirs[0], share: theirs[1] },
    ];
    expect(CPU_MATCH.result(baseState({ over: true, winner: HUMAN, scores: [10, 2] }))).toEqual({
      heading: "Win!",
      outcome: "win",
      sides: sides(["10", "2.50%"], ["2", "0.50%"]),
    });
    expect(CPU_MATCH.result(baseState({ over: true, winner: CPU, scores: [0, 400] }))).toEqual({
      heading: "Lose",
      outcome: "lose",
      sides: sides(["0", "0.00%"], ["400", "100.00%"]),
    });
    expect(CPU_MATCH.result(baseState({ over: true, winner: -1, scores: [5, 5] }))).toEqual({
      heading: "Draw",
      outcome: "draw",
      sides: sides(["5", "1.25%"], ["5", "1.25%"]),
    });

    const pass = { label: null, cards: "", gain: "" };
    expect(CPU_MATCH.historyRow({ type: "pass", player: HUMAN })).toEqual({ who: "あなた", ...pass });
    expect(CPU_MATCH.historyRow({ type: "pass", player: CPU })).toEqual({ who: "CPU", ...pass });
    expect(
      CPU_MATCH.historyRow({ type: "play", player: HUMAN, label: "y = x", cards: ["♠A", "♥Q"], gained: 0 }),
    ).toEqual({ who: "あなた", label: "y = x", cards: "♠A ♥Q", gain: "" });
    expect(
      CPU_MATCH.historyRow({ type: "play", player: CPU, label: "y = -x", cards: ["♦A", "♣K"], gained: 8 }),
    ).toEqual({ who: "CPU", label: "y = -x", cards: "♦A ♣K", gain: "+8" });

    expect(firstSeat("me", 0.9)).toBe(HUMAN);
    expect(firstSeat("cpu", 0.1)).toBe(CPU);
    expect(firstSeat("random", 0.49)).toBe(HUMAN);
    expect(firstSeat("random", 0.5)).toBe(CPU);
  });

  it("shows everything from the viewpoint of the given seat", () => {
    const second = new Perspective(1, "相手");
    expect([second.relative(0), second.relative(1)]).toEqual([1, 0]);
    expect([second.color(0), second.color(1)]).toEqual([COLORS[1], COLORS[0]]);
    expect([second.name(0), second.name(1)]).toEqual(["相手", "あなた"]);
    expect(second.scores(baseState({ scores: [3, 7] }))).toEqual([7, 3]);
    expect(second.shares(baseState({ scores: [0, 400] }))).toEqual(["100.00%", "0.00%"]);
    expect(CPU_MATCH.shares(baseState({ scores: [100, 1] }))).toEqual(["25.00%", "0.25%"]);
    expect(second.turnLabel(baseState({ current: 0 }), false)).toBe("相手の手番");
    expect(second.turnLabel(baseState({ current: 0 }), true)).toBe("相手が考えています…");
    expect(second.turnLabel(baseState({ current: 1 }), true)).toBe("あなたの手番");
    const fin = (winner: 0 | 1) => second.result(baseState({ over: true, winner, scores: [3, 7] }));
    const sides = [
      { name: "あなた", area: "7", share: "1.75%" },
      { name: "相手", area: "3", share: "0.75%" },
    ];
    expect(fin(1)).toEqual({ heading: "Win!", outcome: "win", sides });
    expect(fin(0)).toEqual({ heading: "Lose", outcome: "lose", sides });
    expect(second.historyRow({ type: "pass", player: 0 }).who).toBe("相手");
    const st = baseState();
    const mirrored = baseState({ hands: [[], st.hands[0]] });
    expect(find(mirrored, { cards: [0, 1], form: 0, sa: 1, sb: 1 }, 1)?.id).toBe(0);
  });
});
