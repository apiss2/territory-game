import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MATCHMAKER_NAME } from "../src/matchmaker.js";
import { loadMatchPlayer, settleMatch } from "../src/players.js";
import {
  eventually,
  joinMatch,
  joinQueue,
  matchedId,
  pairPlayers,
  patchRecord,
  playerRow,
  readRecord,
  register,
  startMatch,
  untilState,
  upgrade,
} from "./helpers.js";

type Match = Awaited<ReturnType<typeof startMatch>>;

const settled = (m: Pick<Match, "stub">) => eventually(async () => (await readRecord(m.stub))?.cleanupAt);

async function playOut(m: Match, evictEvery = 0) {
  for (let turn = 0; ;) {
    const states = await Promise.all(m.seats.map((c) => untilState(c, (s) => s.view.turn >= turn)));
    if (states[0].result) return states;
    const { current } = states[0].view;
    const { legal } = states[current].view;
    const move = legal[(turn * 37) % legal.length];
    if (evictEvery && turn % evictEvery === 0) await evictDurableObject(m.stub);
    m.seats[current].send({ type: "play", turn: states[0].view.turn, id: move.id });
    turn = states[0].view.turn + 1;
  }
}

afterEach(() => vi.restoreAllMocks());

describe("match", () => {
  it("plays a whole game across evictions and settles ratings once", async () => {
    const m = await startMatch();
    const [s0, s1] = await playOut(m, 5);
    expect(s0.view.turn).toBe(16);
    expect(s0.result).toEqual(s1.result);
    expect(s0.result?.reason).toBe("score");
    expect(s0.result?.winner).toBe(s0.view.winner);
    await settled(m);
    const rows = await Promise.all(m.players.map((p) => playerRow(p.id)));
    rows.forEach((row, seat) => {
      expect(row?.games).toBe(1);
      expect(row?.wins).toBe(s0.result?.winner === seat ? 1 : 0);
      expect(row?.rating).toBeCloseTo(s0.result!.ratings[seat].rating, 9);
    });
    const record = await readRecord(m.stub);
    await settleMatch(env.DB, record!, Date.now());
    expect(await Promise.all(m.players.map((p) => playerRow(p.id)))).toEqual(rows);
  });

  it.each([
    ["plain", "assisted"],
    ["assisted", "plain"],
  ] as const)("updates only the %s rating", async (division, untouched) => {
    const m = await startMatch(division);
    m.seats[1].send({ type: "resign" });
    const state = await untilState(m.seats[0], (s) => s.result !== null);
    expect(state.division).toBe(division);
    await settled(m);
    expect(await playerRow(m.players[0].id, division)).toMatchObject({ games: 1, wins: 1 });
    expect(await playerRow(m.players[1].id, division)).toMatchObject({ games: 1, wins: 0 });
    for (const p of m.players) {
      expect(await playerRow(p.id, untouched)).toEqual({ rating: 1500, rd: 350, volatility: 0.06, games: 0, wins: 0 });
    }
  });

  it("hides the opponent's hand and legal moves", async () => {
    const m = await startMatch();
    const [s0, s1] = await Promise.all(m.seats.map((c) => untilState(c, () => true)));
    expect([s0.seat, s1.seat]).toEqual([0, 1]);
    expect(s0.view.hand).toHaveLength(6);
    expect(s0.view.legal.length).toBeGreaterThan(0);
    expect(s1.view.legal).toEqual([]);
    const card = (c: { suit: string; label: string }) => `"label":"${c.label}","suit":"${c.suit}"`;
    for (const c of s0.view.hand) expect(JSON.stringify(m.seats[1].messages)).not.toContain(card(c));
    expect(JSON.stringify(m.seats[1].messages)).not.toContain("snapshot");
    expect(s0.remainingMs).toBeGreaterThan(50_000);
    expect(s0.remainingMs).toBeLessThanOrEqual(60_000);
  });

  it("rejects wrong turns, stale turns, illegal moves, and malformed messages without changing state", async () => {
    const m = await startMatch();
    const before = await readRecord(m.stub);
    const cases: [0 | 1, unknown, string][] = [
      [1, { type: "play", turn: 0, id: 0 }, "not_your_turn"],
      [0, { type: "play", turn: 1, id: 0 }, "stale_turn"],
      [0, { type: "play", turn: 0, id: 99999 }, "illegal_move"],
      [0, "garbage", "bad_message"],
    ];
    for (const [seat, message, code] of cases) {
      const client = m.seats[seat];
      client.messages.length = 0;
      client.send(message);
      expect(await client.until(() => client.messages[0])).toEqual({ type: "error", code });
    }
    expect(await readRecord(m.stub)).toEqual(before);
  });

  it("closes a flooding connection", async () => {
    const m = await startMatch();
    for (let k = 0; k < 21; k++) m.seats[0].send("x");
    expect((await m.seats[0].untilClosed()).code).toBe(1008);
  });

  it("ends by resignation, frees both players, and refuses further moves", async () => {
    const m = await startMatch();
    m.seats[1].send({ type: "resign" });
    const state = await untilState(m.seats[0], (s) => s.result !== null);
    expect(state.result).toMatchObject({ winner: 0, reason: "resign" });
    await settled(m);
    expect((await playerRow(m.players[0].id))?.wins).toBe(1);
    m.seats[0].send({ type: "play", turn: 0, id: 0 });
    expect(await m.seats[0].until(() => m.seats[0].messages.find((x) => x.type === "error"))).toMatchObject({
      code: "game_over",
    });
    const queues = [await joinQueue(m.players[0].token), await joinQueue(m.players[1].token)];
    await runInDurableObject(env.MATCHMAKER.getByName(MATCHMAKER_NAME), (_, state) => {
      for (const ws of state.getWebSockets()) {
        ws.serializeAttachment({ ...ws.deserializeAttachment(), joinedAt: 0 });
      }
    });
    await runDurableObjectAlarm(env.MATCHMAKER.getByName(MATCHMAKER_NAME));
    expect(await matchedId(queues[0])).not.toBe(m.matchId);
  });

  it("loses on time when the deadline passes, by alarm or by a late move", async () => {
    const byAlarm = await startMatch();
    await patchRecord(byAlarm.stub, { turnDeadline: Date.now() - 1 });
    await runDurableObjectAlarm(byAlarm.stub);
    expect((await untilState(byAlarm.seats[0], (s) => s.result !== null)).result).toMatchObject({
      winner: 1,
      reason: "timeout",
    });

    const byMove = await startMatch();
    await patchRecord(byMove.stub, { turnDeadline: Date.now() - 1 });
    byMove.seats[0].send({ type: "play", turn: 0, id: 0 });
    const late = await untilState(byMove.seats[1], (s) => s.result !== null);
    expect(late.result).toMatchObject({ winner: 1, reason: "timeout" });
    expect(late.view.turn).toBe(0);
  });

  it("does nothing when the alarm fires before any deadline", async () => {
    const m = await startMatch();
    await runDurableObjectAlarm(m.stub);
    expect((await readRecord(m.stub))?.end).toBeNull();
  });

  it("lets a player reconnect within the grace period", async () => {
    const m = await startMatch();
    m.seats[0].ws.close(1000);
    const away = await untilState(m.seats[1], (s) => !s.connected[0]);
    expect(away.result).toBeNull();
    const back = await joinMatch(m.matchId, m.players[0].token);
    expect((await untilState(back, () => true)).connected).toEqual([true, true]);
    await untilState(m.seats[1], (s) => s.connected[0]);
    expect((await readRecord(m.stub))?.absentUntil).toEqual([null, null]);
  });

  it("loses by disconnection after the grace period", async () => {
    const m = await startMatch();
    m.seats[0].ws.close(1000);
    await untilState(m.seats[1], (s) => !s.connected[0]);
    await patchRecord(m.stub, { absentUntil: [Date.now() - 1, null] });
    await runDurableObjectAlarm(m.stub);
    expect((await untilState(m.seats[1], (s) => s.result !== null)).result).toMatchObject({
      winner: 1,
      reason: "disconnect",
    });
  });

  it("replaces an older connection of the same player without marking it absent", async () => {
    const m = await startMatch();
    const next = await joinMatch(m.matchId, m.players[0].token);
    expect((await m.seats[0].untilClosed()).code).toBe(4001);
    await untilState(next, () => true);
    m.seats[1].send("ping");
    await m.seats[1].until(() => m.seats[1].messages.some((x) => x.type === "error"));
    expect((await readRecord(m.stub))?.absentUntil).toEqual([null, null]);
  });

  it("treats a socket error as a disconnection", async () => {
    const m = await startMatch();
    await runInDurableObject(m.stub, async (instance, state) => {
      await instance.webSocketError(state.getWebSockets("0")[0]);
    });
    expect((await readRecord(m.stub))?.absentUntil[0]).toBeGreaterThan(Date.now());
  });

  it("voids a match nobody joined without touching ratings", async () => {
    const { stub, players } = await pairPlayers();
    const past = Date.now() - 1;
    await patchRecord(stub, { absentUntil: [past, past] });
    await runDurableObjectAlarm(stub);
    await settled({ stub });
    expect((await readRecord(stub))?.end?.reason).toBe("void");
    expect(await playerRow(players[0].id)).toMatchObject({ rating: 1500, games: 0 });
  });

  it("retries settlement after a database failure", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const m = await startMatch();
    await env.DB.exec("ALTER TABLE ratings RENAME TO ratings_down");
    m.seats[0].send({ type: "resign" });
    await untilState(m.seats[1], (s) => s.result !== null);
    await eventually(async () => errors.mock.calls.length > 0);
    expect((await readRecord(m.stub))?.cleanupAt).toBeNull();
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM settled_matches").first("n")).toBe(0);
    await env.DB.exec("ALTER TABLE ratings_down RENAME TO ratings");
    await runDurableObjectAlarm(m.stub);
    await settled(m);
    expect(await playerRow(m.players[1].id)).toMatchObject({ games: 1, wins: 1 });
  });

  it("shows the result to a returning player and deletes everything at cleanup", async () => {
    const m = await startMatch();
    m.seats[0].send({ type: "resign" });
    await settled(m);
    m.seats[1].ws.close(1000);
    const back = await joinMatch(m.matchId, m.players[1].token);
    expect((await untilState(back, () => true)).result?.reason).toBe("resign");
    await runDurableObjectAlarm(m.stub);
    expect((await back.untilClosed()).code).toBe(1000);
    expect(await runInDurableObject(m.stub, async (_, s) => (await s.storage.list()).size)).toBe(0);
    expect((await upgrade(`/api/match/${m.matchId}`, m.players[1].token)).status).toBe(404);
    await runInDurableObject(m.stub, (instance) => instance.alarm());
  });

  it("answers game_over when the record is gone", async () => {
    const m = await startMatch();
    await runInDurableObject(m.stub, (_, state) => state.storage.deleteAll());
    m.seats[0].send({ type: "resign" });
    expect(await m.seats[0].until(() => m.seats[0].messages.find((x) => x.type === "error"))).toMatchObject({
      code: "game_over",
    });
  });

  it("propagates unexpected failures while playing", async () => {
    const m = await startMatch();
    await runInDurableObject(m.stub, async (instance, state) => {
      const socket = state.getWebSockets("0")[0];
      vi.spyOn(state.storage, "put").mockRejectedValueOnce(new Error("disk"));
      await expect(instance.webSocketMessage(socket, '{"type":"play","turn":0,"id":0}')).rejects.toThrow("disk");
    });
  });

  it("refuses strangers and unknown players", async () => {
    const m = await startMatch();
    expect((await upgrade(`/api/match/${m.matchId}`, (await register()).token)).status).toBe(403);
    await expect(loadMatchPlayer(env.DB, "nobody", "plain")).rejects.toThrow("unknown player");
    await runInDurableObject(m.stub, async (instance) => {
      expect((await instance.fetch(new Request("http://do/"))).status).toBe(403);
    });
  });
});
