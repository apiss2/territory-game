import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import type {
  Division,
  MatchServerMessage,
  MatchStateMessage,
  QueueServerMessage,
  Registration,
} from "../../web/src/protocol.js";
import type { MatchDO } from "../src/match.js";
import type { MatchRecord } from "../src/match-state.js";

export const ORIGIN = "http://server.test";

export function call(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(new Request(`${ORIGIN}${path}`, init));
}

let registrations = 0;

export function requestRegistration(ip: string): Promise<Response> {
  return call("/api/me", { method: "POST", headers: { "cf-connecting-ip": ip } });
}

export async function register(): Promise<Registration & { id: string }> {
  const res = await requestRegistration(`client-${registrations++}`);
  const body = await res.json<Registration>();
  const row = await env.DB.prepare("SELECT id FROM players ORDER BY rowid DESC LIMIT 1").first<{ id: string }>();
  return { ...body, id: row!.id };
}

export function upgrade(path: string, token: string, headers: Record<string, string> = {}): Promise<Response> {
  return call(path, {
    headers: { upgrade: "websocket", origin: ORIGIN, "sec-websocket-protocol": `tg, ${token}`, ...headers },
  });
}

export class Client<M> {
  readonly messages: M[] = [];
  closed: { code: number; reason: string } | null = null;
  private wake: (() => void)[] = [];

  constructor(readonly ws: WebSocket) {
    ws.addEventListener("message", (ev) => this.note(() => this.messages.push(JSON.parse(ev.data as string))));
    ws.addEventListener("close", (ev) => this.note(() => (this.closed = { code: ev.code, reason: ev.reason })));
    ws.accept();
  }

  private note(change: () => void) {
    change();
    this.wake.splice(0).forEach((f) => f());
  }

  async until<T>(pick: () => T | null | undefined | false): Promise<T> {
    for (;;) {
      const value = pick();
      if (value) return value;
      await new Promise<void>((resolve) => this.wake.push(resolve));
    }
  }

  untilClosed() {
    return this.until(() => this.closed);
  }

  send(message: unknown) {
    this.ws.send(typeof message === "string" ? message : JSON.stringify(message));
  }
}

export async function connect<M>(path: string, token: string): Promise<Client<M>> {
  const res = await upgrade(path, token);
  if (!res.webSocket) throw new Error(`upgrade failed: ${res.status}`);
  return new Client<M>(res.webSocket);
}

export const joinQueue = (token: string, division: Division = "plain") =>
  connect<QueueServerMessage>(`/api/matchmake/${division}`, token);
export const joinMatch = (matchId: string, token: string) =>
  connect<MatchServerMessage>(`/api/match/${matchId}`, token);

export function lastState(client: Client<MatchServerMessage>): MatchStateMessage | undefined {
  return client.messages.findLast((m): m is MatchStateMessage => m.type === "state");
}

export function untilState(
  client: Client<MatchServerMessage>,
  accept: (s: MatchStateMessage) => boolean,
): Promise<MatchStateMessage> {
  return client.until(() => {
    const state = lastState(client);
    return state && accept(state) ? state : null;
  });
}

export async function matchedId(client: Client<QueueServerMessage>): Promise<string> {
  return (await client.until(() => client.messages[0])).matchId;
}

export async function pairPlayers(division: Division = "plain") {
  const players = [await register(), await register()];
  const queues = [await joinQueue(players[0].token, division), await joinQueue(players[1].token, division)];
  const matchId = await matchedId(queues[0]);
  if ((await matchedId(queues[1])) !== matchId) throw new Error("different matches");
  return { players, matchId, stub: env.MATCH.getByName(matchId) };
}

export async function startMatch(division: Division = "plain") {
  const pairing = await pairPlayers(division);
  const clients = [
    await joinMatch(pairing.matchId, pairing.players[0].token),
    await joinMatch(pairing.matchId, pairing.players[1].token),
  ];
  const states = await Promise.all(clients.map((c) => untilState(c, (s) => s.connected.every(Boolean))));
  const order = states[0].seat === 0 ? [0, 1] : [1, 0];
  return {
    ...pairing,
    seats: order.map((k) => clients[k]) as [Client<MatchServerMessage>, Client<MatchServerMessage>],
    players: order.map((k) => pairing.players[k]),
  };
}

export function readRecord(stub: DurableObjectStub<MatchDO>): Promise<MatchRecord | undefined> {
  return runInDurableObject(stub, (_, state) => state.storage.get<MatchRecord>("record"));
}

export function patchRecord(stub: DurableObjectStub<MatchDO>, patch: Partial<MatchRecord>): Promise<void> {
  return runInDurableObject(stub, async (_, state) => {
    const record = await state.storage.get<MatchRecord>("record");
    await state.storage.put("record", { ...record!, ...patch });
  });
}

export async function eventually<T>(probe: () => Promise<T | null | undefined | false>): Promise<T> {
  for (;;) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
}

export function playerRow(id: string, division: Division = "plain") {
  return env.DB.prepare("SELECT rating, rd, volatility, games, wins FROM ratings WHERE player_id = ? AND division = ?")
    .bind(id, division)
    .first<{ rating: number; rd: number; volatility: number; games: number; wins: number }>();
}
