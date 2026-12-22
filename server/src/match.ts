import { DurableObject } from "cloudflare:workers";
import {
  CLOSE_REPLACED,
  SOCKET_PROTOCOL,
  type ClientMessage,
  type Division,
  type MatchServerMessage,
  type RatingView,
  type Seat,
} from "../../web/src/protocol.js";
import type { PlayerView } from "../../web/src/state.js";
import { parseClientMessage } from "./client-message.js";
import { GameRules, RuleError } from "./game-rules.js";
import type { Rating } from "./glicko2.js";
import {
  advance,
  expiredOutcome,
  finish,
  markAbsent,
  markPresent,
  markSettled,
  nextWakeUp,
  openMatch,
  opponentOf,
  seatOf,
  type Limits,
  type MatchRecord,
} from "./match-state.js";
import { MATCHMAKER_NAME } from "./matchmaker.js";
import { loadMatchPlayer, settleMatch } from "./players.js";
import { countMessage, exceedsLimit, type RateWindow } from "./rate-limit.js";

const RECORD_KEY = "record";
const SETTLE_RETRY_MS = 5_000;

interface Attachment {
  seat: Seat;
  window: RateWindow;
}

function publicRating({ rating, rd }: Rating): RatingView {
  return { rating, rd };
}

function publicRatings([a, b]: [Rating, Rating]): [RatingView, RatingView] {
  return [publicRating(a), publicRating(b)];
}

export class MatchDO extends DurableObject<Env> {
  private readonly rules = new GameRules();
  private readonly limits: Limits = {
    turnMs: Number(this.env.TURN_LIMIT_MS),
    graceMs: Number(this.env.DISCONNECT_GRACE_MS),
  };

  async start(matchId: string, division: Division, playerIds: [string, string]): Promise<void> {
    const [a, b] = await Promise.all(playerIds.map((id) => loadMatchPlayer(this.env.DB, id, division)));
    const seed = crypto.getRandomValues(new BigUint64Array(1))[0];
    await this.save(openMatch(matchId, division, [a, b], this.rules.create(seed, 0), Date.now(), this.limits));
  }

  async isOpen(): Promise<boolean> {
    const record = await this.load();
    return record !== undefined && !record.settled;
  }

  async fetch(request: Request): Promise<Response> {
    const record = await this.load();
    if (!record) return new Response("match not found", { status: 404 });
    const seat = seatOf(record, request.headers.get("x-player-id") ?? "");
    if (seat === null) return new Response("not a participant", { status: 403 });

    for (const old of this.ctx.getWebSockets(String(seat))) old.close(CLOSE_REPLACED, "replaced");
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [String(seat)]);
    const attachment: Attachment = { seat, window: { startedAt: Date.now(), count: 0 } };
    server.serializeAttachment(attachment);
    await this.save(markPresent(record, seat));
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "sec-websocket-protocol": SOCKET_PROTOCOL },
    });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const { seat, window } = ws.deserializeAttachment() as Attachment;
    const counted = countMessage(window, Date.now());
    if (exceedsLimit(counted)) {
      ws.close(1008, "rate limit");
      return;
    }
    ws.serializeAttachment({ seat, window: counted } satisfies Attachment);
    const message = parseClientMessage(raw);
    if (!message) {
      this.send(ws, { type: "error", code: "bad_message" });
      return;
    }
    await this.handle(ws, seat, message);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const { seat } = ws.deserializeAttachment() as Attachment;
    const record = await this.load();
    if (!record || record.end || this.isConnected(seat, ws)) return;
    await this.save(markAbsent(record, seat, Date.now(), this.limits));
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  async alarm(): Promise<void> {
    const record = await this.load();
    if (!record) return;
    if (record.settled) await this.dispose();
    else if (record.end) await this.settle(record);
    else await this.expire(record);
  }

  private async handle(ws: WebSocket, seat: Seat, message: ClientMessage): Promise<void> {
    const record = await this.load();
    if (!record || record.end) {
      this.send(ws, { type: "error", code: "game_over" });
      return;
    }
    if (message.type === "resign") {
      await this.save(finish(record, { winner: opponentOf(seat), reason: "resign" }));
      return;
    }
    const now = Date.now();
    if (now >= nextWakeUp(record, now)) {
      await this.expire(record);
      return;
    }
    try {
      const snapshot = this.rules.play(record.snapshot, seat, message.turn, message.id);
      await this.save(this.scored(advance(record, snapshot, now, this.limits)));
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      this.send(ws, { type: "error", code: e.message });
    }
  }

  private scored(record: MatchRecord): MatchRecord {
    const { winner } = this.rules.view(record.snapshot, 0);
    return winner === null ? record : finish(record, { winner, reason: "score" });
  }

  private async expire(record: MatchRecord): Promise<void> {
    const { current } = this.rules.view(record.snapshot, 0);
    const outcome = expiredOutcome(record, current, Date.now());
    await this.save(outcome ? finish(record, outcome) : record);
  }

  private async settle(record: MatchRecord): Promise<void> {
    try {
      await settleMatch(this.env.DB, record, Date.now());
      await this.env.MATCHMAKER.getByName(MATCHMAKER_NAME).release(
        record.id,
        record.players.map((p) => p.id),
      );
    } catch (e) {
      console.error("settlement failed", e);
      await this.ctx.storage.setAlarm(Date.now() + SETTLE_RETRY_MS);
      return;
    }
    const settled = markSettled(record, Date.now());
    await this.store(settled);
  }

  private async dispose(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "closed");
    await this.ctx.storage.deleteAll();
  }

  private load(): Promise<MatchRecord | undefined> {
    return this.ctx.storage.get<MatchRecord>(RECORD_KEY);
  }

  private async store(record: MatchRecord): Promise<void> {
    await this.ctx.storage.put(RECORD_KEY, record);
    await this.ctx.storage.setAlarm(nextWakeUp(record, Date.now()));
  }

  private async save(record: MatchRecord): Promise<void> {
    await this.store(record);
    this.broadcast(record);
  }

  private broadcast(record: MatchRecord): void {
    for (const seat of [0, 1] as const) {
      const sockets = this.ctx.getWebSockets(String(seat)).filter((ws) => ws.readyState === WebSocket.OPEN);
      if (sockets.length === 0) continue;
      const message = this.describe(record, seat, this.rules.view(record.snapshot, seat));
      for (const ws of sockets) this.send(ws, message);
    }
  }

  private describe(record: MatchRecord, seat: Seat, view: PlayerView): MatchServerMessage {
    const { end } = record;
    return {
      type: "state",
      view,
      seat,
      division: record.division,
      players: publicRatings([record.players[0].rating, record.players[1].rating]),
      connected: [record.absentUntil[0] === null, record.absentUntil[1] === null],
      remainingMs: Math.max(0, record.turnDeadline - Date.now()),
      result: end && { winner: end.winner, reason: end.reason, ratings: publicRatings(end.ratings) },
    };
  }

  private isConnected(seat: Seat, except: WebSocket): boolean {
    return this.ctx.getWebSockets(String(seat)).some((ws) => ws !== except && ws.readyState === WebSocket.OPEN);
  }

  private send(ws: WebSocket, message: MatchServerMessage): void {
    ws.send(JSON.stringify(message));
  }
}
