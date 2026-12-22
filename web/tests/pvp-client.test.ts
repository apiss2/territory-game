import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerApi, WsEngine, createPvpClient, type PvpEvent, type PvpStatus } from "../src/pvp-client.js";
import { matchState } from "./fixtures.js";

const STANDING = { rating: 1500, rd: 350, games: 0, wins: 0 };
const STRONG = { ...STANDING, rating: 1700 };
const PROFILE = { plain: STANDING, assisted: STANDING };
const URL_BASE = "http://server.test";

class FakeSocket {
  static all: FakeSocket[] = [];
  readonly sent: unknown[] = [];
  closedByClient = false;
  private readonly listeners: Record<string, ((ev: unknown) => void)[]> = { message: [], close: [] };

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.all.push(this);
  }
  addEventListener(type: string, listener: (ev: unknown) => void) {
    this.listeners[type].push(listener);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.closedByClient = true;
  }
  receive(message: unknown) {
    this.listeners.message.forEach((l) => l({ data: JSON.stringify(message) }));
  }
  drop(code = 1006) {
    this.listeners.close.forEach((l) => l({ code }));
  }
}

const latest = () => FakeSocket.all.at(-1)!;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function setup(fetchImpl: () => Promise<Response> = async () => json({ token: "t1", player: PROFILE }, 201)) {
  const fetchMock = vi.fn<typeof fetch>(fetchImpl);
  vi.stubGlobal("fetch", fetchMock);
  const engine = new WsEngine(URL_BASE, new PlayerApi(URL_BASE, localStorage));
  const events: PvpEvent[] = [];
  const unsubscribe = engine.subscribe((e) => events.push(e));
  const status = () => (events.findLast((e) => e.type === "status") as { status: PvpStatus }).status;
  return { engine, events, status, fetchMock, unsubscribe };
}

async function enterMatch() {
  const ctx = setup();
  await ctx.engine.search("plain");
  latest().receive({ type: "matched", matchId: "m1" });
  const socket = latest();
  socket.receive(matchState());
  return { ...ctx, socket };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000 });
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.all = [];
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sign in", () => {
  it("registers once and reuses the stored token", async () => {
    const first = setup();
    await first.engine.search("plain");
    expect(first.fetchMock.mock.calls).toEqual([[`${URL_BASE}/api/me`, { method: "POST" }]]);
    expect(localStorage.getItem("tg.token")).toBe("t1");
    expect(first.events).toEqual([
      { type: "status", status: { phase: "searching", division: "plain", standing: null } },
      { type: "status", status: { phase: "searching", division: "plain", standing: STANDING } },
    ]);

    const second = setup(async () => json({ ...PROFILE, assisted: STRONG }));
    await second.engine.search("assisted");
    expect(second.fetchMock.mock.calls).toEqual([[`${URL_BASE}/api/me`, { headers: { authorization: "Bearer t1" } }]]);
    expect(second.status()).toEqual({ phase: "searching", division: "assisted", standing: STRONG });
    expect(latest().url).toBe("ws://server.test/api/matchmake/assisted");
    latest().drop();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.all).toHaveLength(3);
    expect(latest().url).toBe("ws://server.test/api/matchmake/assisted");
    expect(latest().protocols).toEqual(["tg", "t1"]);
  });

  it("registers again when the stored token is unknown to the server", async () => {
    localStorage.setItem("tg.token", "old");
    const replies = [json({ error: "unauthorized" }, 401), json({ token: "new", player: PROFILE }, 201)];
    const { engine } = setup(async () => replies.shift()!);
    await engine.search("plain");
    expect(localStorage.getItem("tg.token")).toBe("new");
    expect(latest().protocols).toEqual(["tg", "new"]);
  });

  it("keeps the token and reports the failure when the server is broken", async () => {
    localStorage.setItem("tg.token", "keep");
    const { engine, status } = setup(async () => json({}, 500));
    await engine.search("plain");
    expect(status()).toEqual({ phase: "failed", message: "プレイヤー情報の取得に失敗しました: 500" });
    expect(localStorage.getItem("tg.token")).toBe("keep");
    localStorage.clear();
    await engine.search("plain");
    expect(status()).toEqual({ phase: "failed", message: "プレイヤー登録に失敗しました: 500" });
    expect(FakeSocket.all).toHaveLength(0);
  });

  it("reports non-Error rejections", async () => {
    const { engine, status } = setup(() => Promise.reject("offline"));
    await engine.search("plain");
    expect(status()).toEqual({ phase: "failed", message: "offline" });
  });

  it("ignores a sign-in that finishes after leaving", async () => {
    for (const settle of ["resolve", "reject"] as const) {
      let finish = () => {};
      const { engine, status } = setup(
        () =>
          new Promise((resolve, reject) => {
            finish = () => (settle === "resolve" ? resolve(json({ token: "t", player: PROFILE })) : reject("late"));
          }),
      );
      const searching = engine.search("plain");
      engine.leave();
      finish();
      await searching;
      expect(status()).toEqual({ phase: "idle" });
      expect(FakeSocket.all).toHaveLength(0);
    }
  });
});

describe("match", () => {
  it("moves from the queue to the match and sends actions", async () => {
    const { engine, status, socket } = await enterMatch();
    expect(FakeSocket.all[0].closedByClient).toBe(true);
    expect(socket.url).toBe("ws://server.test/api/match/m1");
    expect(status()).toEqual({ phase: "playing", match: matchState(), online: true, deadline: 61_000 });
    engine.play(1, 5);
    engine.resign();
    expect(socket.sent).toEqual([{ type: "play", turn: 1, id: 5 }, { type: "resign" }]);
  });

  it("forwards rejections and stops notifying after unsubscribe", async () => {
    const { events, socket, unsubscribe } = await enterMatch();
    socket.receive({ type: "error", code: "stale_turn" });
    expect(events.at(-1)).toEqual({ type: "rejected", code: "stale_turn" });
    const count = events.length;
    unsubscribe();
    socket.receive(matchState());
    expect(events).toHaveLength(count);
  });

  it("finishes once and ignores the socket afterwards", async () => {
    const { engine, status, socket, events } = await enterMatch();
    const rating = { rating: 1500, rd: 90 };
    const fin = matchState({ result: { winner: 1, reason: "score", ratings: [rating, rating] } });
    socket.receive(fin);
    expect(status()).toEqual({ phase: "finished", match: fin });
    expect(socket.closedByClient).toBe(true);
    const count = events.length;
    socket.drop();
    socket.receive(matchState());
    engine.resign();
    await vi.runAllTimersAsync();
    expect(events).toHaveLength(count);
    expect(socket.sent).toEqual([]);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("reconnects to the match and blocks actions while offline", async () => {
    const { engine, status, socket } = await enterMatch();
    socket.drop();
    expect(status()).toMatchObject({ phase: "playing", online: false });
    engine.play(1, 5);
    expect(socket.sent).toEqual([]);
    vi.advanceTimersByTime(499);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(latest().url).toBe("ws://server.test/api/match/m1");
    engine.resign();
    expect(latest().sent).toEqual([]);
    latest().receive(matchState({ view: { turn: 2 } }));
    expect(status()).toMatchObject({ phase: "playing", online: true, match: { view: { turn: 2 } } });
    latest().drop();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.all).toHaveLength(4);
  });

  it("gives up after repeated failures and starts over on the next search", async () => {
    const { engine, status } = setup();
    await engine.search("plain");
    for (let k = 0; k < 9; k++) {
      expect(status().phase).toBe("searching");
      latest().drop();
      vi.advanceTimersByTime(5_000);
      expect(FakeSocket.all).toHaveLength(k + 2);
    }
    latest().drop();
    expect(status()).toEqual({ phase: "failed", message: "サーバに接続できません" });
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(10);
    localStorage.clear();
    await engine.search("plain");
    latest().drop();
    vi.advanceTimersByTime(500);
    expect(FakeSocket.all).toHaveLength(12);
  });

  it("does not show a match when the first connection to it fails", async () => {
    const { engine, status } = setup();
    await engine.search("plain");
    latest().receive({ type: "matched", matchId: "m1" });
    latest().drop();
    expect(status().phase).toBe("searching");
    vi.advanceTimersByTime(500);
    expect(latest().url).toBe("ws://server.test/api/match/m1");
  });

  it("does not reconnect when replaced by another window or after leaving", async () => {
    const replaced = await enterMatch();
    replaced.socket.drop(4001);
    expect(replaced.status()).toEqual({ phase: "failed", message: "別の画面で対人戦が開かれました" });

    localStorage.clear();
    const left = setup();
    await left.engine.search("plain");
    latest().drop();
    left.engine.leave();
    expect(left.status()).toEqual({ phase: "idle" });
    const count = FakeSocket.all.length;
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(count);
  });

  it("uses the server address of the page and wss for https", async () => {
    document.head.innerHTML = '<meta name="tg-server" content="https://api.test">';
    setup();
    await createPvpClient().search("plain");
    expect(latest().url).toBe("wss://api.test/api/matchmake/plain");
  });
});
