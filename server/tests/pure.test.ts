import { describe, expect, it } from "vitest";
import { countMessage, parseClientMessage, type RateWindow } from "../src/client-message.js";
import { INITIAL_RATING, rateMatch, updateRating, type Rating } from "../src/glicko2.js";
import { Match, type MatchRecord } from "../src/match-state.js";
import { pairUp } from "../src/queue.js";

function open(patch: Partial<MatchRecord> = {}): Match {
  const limits = { turnMs: 60, graceMs: 30 };
  const players: MatchRecord["players"] = [
    { id: "a", rating: INITIAL_RATING },
    { id: "b", rating: INITIAL_RATING },
  ];
  const { record } = Match.open({ id: "m", division: "plain", players, snapshot: "s" }, 1000, limits);
  return new Match({ ...record, ...patch }, limits);
}

describe("glicko2", () => {
  it("reproduces the example of the Glicko-2 paper", () => {
    const player = { rating: 1500, rd: 200, volatility: 0.06 };
    const next = updateRating(player, [
      { opponent: { rating: 1400, rd: 30, volatility: 0.06 }, score: 1 },
      { opponent: { rating: 1550, rd: 100, volatility: 0.06 }, score: 0 },
      { opponent: { rating: 1700, rd: 300, volatility: 0.06 }, score: 0 },
    ]);
    expect(next.rating).toBeCloseTo(1464.06, 1);
    expect(next.rd).toBeCloseTo(151.52, 1);
    expect(next.volatility).toBeCloseTo(0.05999, 4);
  });

  it("moves equal players symmetrically and leaves a draw between equals unchanged", () => {
    const [w, l] = rateMatch([INITIAL_RATING, INITIAL_RATING], 0);
    expect(w.rating - 1500).toBeCloseTo(1500 - l.rating, 9);
    expect(w.rating).toBeGreaterThan(1500);
    expect(w.rd).toBeLessThan(350);
    const [l2, w2] = rateMatch([INITIAL_RATING, INITIAL_RATING], 1);
    expect([l2, w2]).toEqual([l, w]);
    const [d0, d1] = rateMatch([INITIAL_RATING, INITIAL_RATING], -1);
    expect(d0.rating).toBeCloseTo(1500, 9);
    expect(d1.rating).toBeCloseTo(1500, 9);
  });

  it("raises volatility after an upset and rewards it more than an expected win", () => {
    const weak: Rating = { rating: 1000, rd: 40, volatility: 0.06 };
    const strong: Rating = { rating: 2400, rd: 40, volatility: 0.06 };
    const [upset] = rateMatch([weak, strong], 0);
    const [, expected] = rateMatch([weak, strong], 1);
    expect(upset.volatility).toBeGreaterThan(0.06);
    expect(upset.rating - 1000).toBeGreaterThan(expected.rating - 2400);
    expect(expected.rating).toBeGreaterThan(2400);
  });

  it("keeps ratings finite and rd bounded over extreme inputs", () => {
    for (const rating of [0, 1500, 4000]) {
      for (const rd of [1, 350]) {
        for (const volatility of [0.0001, 0.06, 2]) {
          for (const winner of [0, 1, -1] as const) {
            for (const r of rateMatch([{ rating, rd, volatility }, INITIAL_RATING], winner)) {
              expect(Number.isFinite(r.rating) && Number.isFinite(r.volatility)).toBe(true);
              expect(r.rd).toBeGreaterThan(0);
              expect(r.rd).toBeLessThanOrEqual(350);
            }
          }
        }
      }
    }
  });
});

describe("queue", () => {
  const entry = (playerId: string, rating: number, joinedAt = 0) => ({ playerId, rating, joinedAt });
  const ids = (pairs: { playerId: string }[][]) => pairs.map((p) => p.map((e) => e.playerId));

  it("widens the gap with waiting time and never below the base", () => {
    const paired = (gap: number, now: number) => pairUp([entry("a", 0, 1000), entry("b", gap, 1000)], now).length === 1;
    expect([paired(100, 1000), paired(101, 1000)]).toEqual([true, false]);
    expect([paired(200, 6000), paired(201, 6000)]).toEqual([true, false]);
    expect([paired(100, 0), paired(101, 0)]).toEqual([true, false]);
  });

  it("pairs at the boundary and refuses just outside of it", () => {
    expect(ids(pairUp([entry("a", 1500), entry("b", 1600)], 0))).toEqual([["a", "b"]]);
    expect(pairUp([entry("a", 1500), entry("b", 1601)], 0)).toEqual([]);
    expect(ids(pairUp([entry("a", 1500), entry("b", 1601)], 50))).toEqual([["a", "b"]]);
    expect(pairUp([], 0)).toEqual([]);
    expect(pairUp([entry("a", 1500)], 0)).toEqual([]);
  });

  it("serves the longest waiting player first with the nearest opponent", () => {
    const queue = [entry("late", 1505, 30), entry("far", 1580, 20), entry("near", 1490, 10), entry("first", 1500, 0)];
    expect(ids(pairUp(queue, 30))).toEqual([
      ["first", "late"],
      ["near", "far"],
    ]);
    expect(queue[0].playerId).toBe("late");
  });

  it("skips a player without a suitable opponent", () => {
    expect(ids(pairUp([entry("x", 3000, 0), entry("a", 1500, 1), entry("b", 1500, 2)], 2))).toEqual([["a", "b"]]);
  });
});

describe("rate limit", () => {
  it("allows 20 messages per window and resets at the boundary", () => {
    let window: RateWindow | null = { startedAt: 0, count: 0 };
    for (let k = 0; k < 20; k++) window = countMessage(window!, 9_999);
    expect(window).toEqual({ startedAt: 0, count: 20 });
    expect(countMessage(window!, 9_999)).toBeNull();
    expect(countMessage(window!, 10_000)).toEqual({ startedAt: 10_000, count: 1 });
  });
});

describe("client message", () => {
  it("accepts well-formed messages and drops unknown fields", () => {
    expect(parseClientMessage('{"type":"resign","seat":1}')).toEqual({ type: "resign" });
    expect(parseClientMessage('{"type":"play","turn":0,"id":4294967295,"x":1}')).toEqual({
      type: "play",
      turn: 0,
      id: 4294967295,
    });
  });

  it.each([
    "",
    "null",
    "1",
    "[]",
    "{}",
    '{"type":"cpu"}',
    '{"type":"play"}',
    '{"type":"play","turn":1}',
    '{"type":"play","turn":-1,"id":0}',
    '{"type":"play","turn":0,"id":1.5}',
    '{"type":"play","turn":0,"id":4294967296}',
    '{"type":"play","turn":"0","id":0}',
    `{"type":"resign","pad":"${"x".repeat(128)}"}`,
  ])("rejects %s", (raw) => {
    expect(parseClientMessage(raw)).toBeNull();
  });

  it("rejects binary", () => {
    expect(parseClientMessage(new TextEncoder().encode('{"type":"resign"}').buffer)).toBeNull();
  });
});

describe("match state", () => {
  it("wakes at the earliest deadline, immediately after the end, and at cleanup", () => {
    expect(open().nextWakeUp(1000)).toBe(1030);
    const present = open().markPresent(0).markPresent(1);
    expect(present.nextWakeUp(1000)).toBe(1060);
    expect(present.markAbsent(1, 1010).nextWakeUp(1010)).toBe(1040);
    expect(present.advance("t", 1050).nextWakeUp(1050)).toBe(1110);
    const ended = present.finish({ winner: 0, reason: "resign" });
    expect(ended.nextWakeUp(1234)).toBe(1234);
    expect(ended.settled).toBe(false);
    expect(ended.settle(2000).nextWakeUp(2000)).toBe(602_000);
    expect(ended.settle(2000).settled).toBe(true);
  });

  it("changes only the given seat and keeps the original match", () => {
    const match = open();
    expect(match.markPresent(0).record.absentUntil).toEqual([null, 1030]);
    expect(match.markPresent(1).record.absentUntil).toEqual([1030, null]);
    expect(match.record.absentUntil).toEqual([1030, 1030]);
  });

  it("decides the outcome by the earliest expired deadline", () => {
    const at = (absentUntil: MatchRecord["absentUntil"], now: number, current: 0 | 1 = 0) =>
      open({ absentUntil, turnDeadline: 1060 }).expiredOutcome(current, now);
    expect(at([null, null], 1059)).toBeNull();
    expect(at([null, null], 1060)).toEqual({ winner: 1, reason: "timeout" });
    expect(at([null, null], 1060, 1)).toEqual({ winner: 0, reason: "timeout" });
    expect(at([1050, null], 1049)).toBeNull();
    expect(at([1050, null], 1050)).toEqual({ winner: 1, reason: "disconnect" });
    expect(at([1050, 1040], 9999)).toEqual({ winner: 0, reason: "disconnect" });
    expect(at([1050, 1050], 1050)).toEqual({ winner: -1, reason: "void" });
    expect(at([1070, null], 9999)).toEqual({ winner: 1, reason: "timeout" });
  });

  it("keeps ratings for void matches and maps players to seats", () => {
    expect(open().finish({ winner: -1, reason: "void" }).record.end?.ratings).toEqual([INITIAL_RATING, INITIAL_RATING]);
    expect(open().finish({ winner: 1, reason: "resign" }).record.end?.ratings[1].rating).toBeGreaterThan(1500);
    expect(["a", "b", "c", null].map((id) => open().seatOf(id))).toEqual([0, 1, null, null]);
  });
});
