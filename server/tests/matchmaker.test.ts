import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MATCHMAKER_NAME } from "../src/matchmaker.js";
import { MatchDO } from "../src/match.js";
import { eventually, joinQueue, matchedId, pairPlayers, register } from "./helpers.js";

const matchmaker = () => env.MATCHMAKER.getByName(MATCHMAKER_NAME);

async function setRating(id: string, rating: number) {
  await env.DB.prepare("UPDATE ratings SET rating = ? WHERE player_id = ?").bind(rating, id).run();
}

function rewindJoinTime(ms: number) {
  return runInDurableObject(matchmaker(), (_, state) => {
    for (const ws of state.getWebSockets()) {
      const a = ws.deserializeAttachment();
      ws.serializeAttachment({ ...a, joinedAt: a.joinedAt - ms });
    }
  });
}

afterEach(() => vi.restoreAllMocks());

describe("matchmaker", () => {
  it("gives both players the same match and closes the queue sockets", async () => {
    const [a, b] = [await register(), await register()];
    const qa = await joinQueue(a.token);
    expect(qa.messages).toEqual([]);
    const qb = await joinQueue(b.token);
    expect(await matchedId(qa)).toBe(await matchedId(qb));
    expect((await qa.untilClosed()).code).toBe(1000);
  });

  it("never pairs a player with itself and replaces the older connection", async () => {
    const a = await register();
    const first = await joinQueue(a.token);
    const second = await joinQueue(a.token);
    expect((await first.untilClosed()).code).toBe(4001);
    expect(second.messages).toEqual([]);
    const b = await register();
    const other = await joinQueue(b.token);
    expect(await matchedId(second)).toBe(await matchedId(other));
    expect(first.messages).toEqual([]);
  });

  it("pairs distant ratings only after waiting", async () => {
    const [a, b] = [await register(), await register()];
    await setRating(b.id, 1700);
    const qa = await joinQueue(a.token);
    const qb = await joinQueue(b.token);
    expect(await runDurableObjectAlarm(matchmaker())).toBe(true);
    expect(qa.messages).toEqual([]);
    await rewindJoinTime(5_000);
    expect(await runDurableObjectAlarm(matchmaker())).toBe(true);
    expect(await matchedId(qa)).toBe(await matchedId(qb));
    expect(await runDurableObjectAlarm(matchmaker())).toBe(false);
  });

  it("pairs only players of the same division, using the rating of that division", async () => {
    const players = [await register(), await register(), await register()];
    await env.DB.prepare("UPDATE ratings SET rating = 2500 WHERE player_id = ? AND division = 'assisted'")
      .bind(players[0].id)
      .run();
    const plain = await joinQueue(players[0].token, "plain");
    const assisted = await joinQueue(players[1].token, "assisted");
    await rewindJoinTime(3_600_000);
    await runDurableObjectAlarm(matchmaker());
    expect([plain.messages, assisted.messages]).toEqual([[], []]);
    const other = await joinQueue(players[2].token, "plain");
    expect(await matchedId(plain)).toBe(await matchedId(other));
    expect(assisted.messages).toEqual([]);
  });

  it("moves a player between divisions without queueing twice", async () => {
    const [a, b] = [await register(), await register()];
    const plain = await joinQueue(a.token, "plain");
    const assisted = await joinQueue(a.token, "assisted");
    expect((await plain.untilClosed()).code).toBe(4001);
    const other = await joinQueue(b.token, "plain");
    expect([assisted.messages, other.messages]).toEqual([[], []]);
  });

  it("returns to the match in progress from the queue of another division", async () => {
    const { players, matchId } = await pairPlayers("assisted");
    expect(await matchedId(await joinQueue(players[0].token, "plain"))).toBe(matchId);
  });

  it("does not pair a player who left the queue", async () => {
    const [a, b] = [await register(), await register()];
    const qa = await joinQueue(a.token);
    qa.ws.close(1000);
    await eventually(() => runInDurableObject(matchmaker(), (_, state) => state.getWebSockets().length === 0));
    const qb = await joinQueue(b.token);
    expect(qb.messages).toEqual([]);
  });

  it("returns a player to the match in progress instead of queueing", async () => {
    const { players, matchId } = await pairPlayers();
    expect(await matchedId(await joinQueue(players[0].token))).toBe(matchId);
  });

  it("queues again when the recorded match no longer exists", async () => {
    const { players, stub } = await pairPlayers();
    await runInDurableObject(stub, (_, state) => state.storage.deleteAll());
    const q = await joinQueue(players[0].token);
    expect(q.messages).toEqual([]);
  });

  it("releases only the given match", async () => {
    const { players, matchId } = await pairPlayers();
    const ids = players.map((p) => p.id);
    const active = () =>
      runInDurableObject(matchmaker(), async (_, state) => (await state.storage.list({ prefix: "active:" })).size);
    await matchmaker().release("another", ids);
    expect(await active()).toBe(2);
    await matchmaker().release(matchId, ids);
    expect(await active()).toBe(0);
  });

  it("keeps players waiting when the match cannot be started", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const start = vi.spyOn(MatchDO.prototype, "start").mockRejectedValueOnce(new Error("down"));
    const [a, b] = [await register(), await register()];
    const qa = await joinQueue(a.token);
    const qb = await joinQueue(b.token);
    expect(start).toHaveBeenCalledTimes(1);
    expect([qa.messages, qb.messages]).toEqual([[], []]);
    expect(await runDurableObjectAlarm(matchmaker())).toBe(true);
    expect(await matchedId(qa)).toBe(await matchedId(qb));
  });

  it("still notifies the remaining player when the other leaves while the match opens", async () => {
    const [a, b] = [await register(), await register()];
    const qa = await joinQueue(a.token);
    const original = MatchDO.prototype.start;
    vi.spyOn(MatchDO.prototype, "start").mockImplementationOnce(async function (this: MatchDO, ...args) {
      await original.apply(this, args);
      await scheduler.wait(200);
    });
    const joining = joinQueue(b.token);
    await scheduler.wait(50);
    qa.ws.close(1000);
    const qb = await joining;
    expect(await matchedId(qb)).toMatch(/^[0-9a-f-]{36}$/);
    expect(qa.messages).toEqual([]);
  });

  it("closes a queue socket that sends messages", async () => {
    const q = await joinQueue((await register()).token);
    q.send("hello");
    expect((await q.untilClosed()).code).toBe(1008);
  });
});
