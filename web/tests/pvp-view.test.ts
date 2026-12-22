import { describe, expect, it } from "vitest";
import type { EndReason, MatchResult } from "../src/protocol.js";
import { boardStateOf, clockText, matchOf, perspectiveOf, pvpPanel, rejectionText } from "../src/pvp-view.js";
import { matchState } from "./fixtures.js";

const result = (winner: 0 | 1 | -1, reason: EndReason, mine = 1520.6): MatchResult => ({
  winner,
  reason,
  ratings: [
    { rating: 1580, rd: 80 },
    { rating: mine, rd: 88 },
  ],
});

describe("pvp view", () => {
  it("places the own hand at the own seat and hides it from the other", () => {
    const second = boardStateOf(matchState());
    expect(second.hands).toEqual([[], matchState().view.hand]);
    expect(second).toMatchObject({ over: false, winner: null, turn: 1 });
    expect(second.legal).toHaveLength(1);
    const first = boardStateOf(matchState({ seat: 0 }));
    expect(first.hands).toEqual([matchState().view.hand, []]);
  });

  it("ends the board by the match result even before the last turn", () => {
    const st = boardStateOf(matchState({ result: result(1, "resign") }));
    expect(st).toMatchObject({ over: true, winner: 1, legal: [], turn: 1 });
    expect(boardStateOf(matchState({ result: result(0, "timeout") })).winner).toBe(0);
  });

  it("offers an empty board without a match", () => {
    expect(boardStateOf(null)).toEqual({
      rules: { turns: 16 },
      turn: 0,
      current: 1,
      first: 0,
      over: false,
      deckCount: 0,
      hands: [[], []],
      segments: [],
      claims: [],
      scores: [0, 0],
      scoresExact: ["0", "0"],
      legal: [],
      history: [],
      winner: null,
    });
    expect(perspectiveOf(null)).toEqual({ seat: 0, opponent: "相手" });
    expect(perspectiveOf(matchState())).toEqual({ seat: 1, opponent: "相手" });
    expect(matchOf({ phase: "idle" })).toBeNull();
    expect(matchOf({ phase: "finished", match: matchState() })).toEqual(matchState());
  });

  it("rounds the clock up and never below zero", () => {
    expect(clockText(10_000, 0)).toBe("残り 10 秒");
    expect(clockText(10_000, 1)).toBe("残り 10 秒");
    expect(clockText(10_000, 9_999)).toBe("残り 1 秒");
    expect(clockText(10_000, 10_000)).toBe("残り 0 秒");
    expect(clockText(10_000, 20_000)).toBe("残り 0 秒");
  });

  it("translates rejection codes", () => {
    expect(rejectionText("stale_turn")).toBe("局面が更新されました");
    expect(rejectionText("not_your_turn")).toBe("あなたの手番ではありません");
    expect(rejectionText("illegal_move")).toBe("その線は引けません");
    expect(rejectionText("game_over")).toBe("対局は終了しています");
    expect(rejectionText("x")).toBe("操作を受け付けられませんでした: x");
  });

  it("describes each phase", () => {
    const off = { ratings: "", canCancel: false, canResign: false, alert: false };
    expect(pvpPanel({ phase: "idle" })).toEqual({ ...off, message: "対戦相手を探して対局を始めます" });
    const searching = { ...off, message: "対戦相手を探しています…", canCancel: true };
    expect(pvpPanel({ phase: "searching", division: "plain", standing: null })).toEqual({
      ...searching,
      ratings: "補助輪なし",
    });
    const standing = { rating: 1499.6, rd: 1, games: 1, wins: 1 };
    expect(pvpPanel({ phase: "searching", division: "assisted", standing })).toEqual({
      ...searching,
      ratings: "補助輪ありのレート 1500",
    });
    expect(pvpPanel({ phase: "failed", message: "x" })).toEqual({ ...off, message: "x", alert: true });

    const playing = { phase: "playing", online: true, deadline: 0 } as const;
    const base = { ratings: "補助輪なし ・ あなた 1500 ・ 相手 1600", canCancel: false };
    expect(pvpPanel({ ...playing, match: matchState() })).toEqual({
      ...base,
      message: "対局中",
      canResign: true,
      alert: false,
    });
    expect(pvpPanel({ ...playing, match: matchState({ connected: [false, true] }) })).toEqual({
      ...base,
      message: "相手の接続を待っています…",
      canResign: true,
      alert: true,
    });
    expect(pvpPanel({ ...playing, online: false, match: matchState() })).toEqual({
      ...base,
      message: "再接続しています…",
      canResign: false,
      alert: true,
    });
  });

  it.each([
    [result(1, "score"), "対局終了"],
    [result(1, "resign"), "相手が投了しました"],
    [result(0, "resign"), "投了しました"],
    [result(1, "timeout"), "相手の時間切れです"],
    [result(0, "timeout"), "時間切れです"],
    [result(1, "disconnect"), "相手の接続が切れました"],
    [result(0, "disconnect"), "接続が切れました"],
    [result(-1, "void"), "無効試合になりました"],
  ])("explains the end %#", (r, message) => {
    expect(pvpPanel({ phase: "finished", match: matchState({ result: r }) })).toEqual({
      message,
      ratings: "補助輪なしのレート 1500 → 1521（+21）",
      canCancel: false,
      canResign: false,
      alert: false,
    });
  });

  it("signs rating changes", () => {
    const ratings = (mine: number) =>
      pvpPanel({ phase: "finished", match: matchState({ result: result(0, "score", mine) }) }).ratings;
    expect(ratings(1480)).toBe("補助輪なしのレート 1500 → 1480（-20）");
    expect(ratings(1500.4)).toBe("補助輪なしのレート 1500 → 1500（+0）");
  });
});
