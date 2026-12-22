import { DurableObject } from "cloudflare:workers";
import type { ClientMessage, Division, MatchServerMessage, RatingView } from "../../web/src/protocol.js";
import type { Seat } from "../../web/src/state.js";
import { RuleError } from "../../web/src/wasm.js";
import { countMessage, parseClientMessage, type RateWindow } from "./client-message.js";
import { GameRules } from "./game-rules.js";
import type { Rating } from "./glicko2.js";
import { Match, opponentOf, type MatchRecord } from "./match-state.js";
import { MATCHMAKER_NAME } from "./matchmaker.js";
import { loadMatchPlayer, settleMatch } from "./players.js";
import { PLAYER_HEADERS, acceptSocket, isOpen } from "./sockets.js";

const RECORD_KEY = "record";
const SETTLE_RETRY_MS = 5_000;

interface Attachment {
  seat: Seat;
  window: RateWindow;
}

function publicRating({ rating, rd }: Rating): RatingView {
  return { rating, rd };
}

export class MatchDO extends DurableObject<Env> {
  private readonly rules = new GameRules();
  private readonly limits = {
    turnMs: Number(this.env.TURN_LIMIT_MS),
    graceMs: Number(this.env.DISCONNECT_GRACE_MS),
  };

  async start(id: string, division: Division, playerIds: [string, string]): Promise<void> {
    const [a, b] = await Promise.all(playerIds.map((player) => loadMatchPlayer(this.env.DB, player, division)));
    const snapshot = this.rules.create(crypto.getRandomValues(new BigUint64Array(1))[0], 0);
    await this.save(Match.open({ id, division, players: [a, b], snapshot }, Date.now(), this.limits));
  }

  async isOpen(): Promise<boolean> {
    return (await this.load())?.settled === false;
  }

  async fetch(request: Request): Promise<Response> {
    const match = await this.load();
    if (!match) return new Response("match not found", { status: 404 });
    const seat = match.seatOf(request.headers.get(PLAYER_HEADERS.id));
    if (seat === null) return new Response("not a participant", { status: 403 });
    const attachment: Attachment = { seat, window: { startedAt: Date.now(), count: 0 } };
    const { response } = acceptSocket(this.ctx, String(seat), attachment);
    await this.save(match.markPresent(seat));
    return response;
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const attachment: Attachment = ws.deserializeAttachment();
    const window = countMessage(attachment.window, Date.now());
    if (!window) return ws.close(1008, "rate limit");
    ws.serializeAttachment({ ...attachment, window } satisfies Attachment);
    const message = parseClientMessage(raw);
    if (message) await this.handle(ws, attachment.seat, message);
    else this.send(ws, { type: "error", code: "bad_message" });
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const { seat }: Attachment = ws.deserializeAttachment();
    const match = await this.load();
    const connected = this.openSockets(seat).some((other) => other !== ws);
    if (match && !match.record.end && !connected) await this.save(match.markAbsent(seat, Date.now()));
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  async alarm(): Promise<void> {
    const match = await this.load();
    if (!match) return;
    if (match.settled) await this.dispose();
    else if (match.record.end) await this.settle(match);
    else await this.expire(match);
  }

  private async handle(ws: WebSocket, seat: Seat, message: ClientMessage): Promise<void> {
    const match = await this.load();
    if (!match || match.record.end) return this.send(ws, { type: "error", code: "game_over" });
    if (message.type === "resign") return this.save(match.finish({ winner: opponentOf(seat), reason: "resign" }));
    const now = Date.now();
    if (now >= match.nextDeadline) return this.expire(match);
    try {
      const snapshot = this.rules.play(match.record.snapshot, seat, message.turn, message.id);
      const { winner } = this.rules.view(snapshot, 0);
      const next = match.advance(snapshot, now);
      await this.save(winner === null ? next : next.finish({ winner, reason: "score" }));
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      this.send(ws, { type: "error", code: e.message });
    }
  }

  private async expire(match: Match): Promise<void> {
    const { current } = this.rules.view(match.record.snapshot, 0);
    const outcome = match.expiredOutcome(current, Date.now());
    await this.save(outcome ? match.finish(outcome) : match);
  }

  private async settle(match: Match): Promise<void> {
    const { id, players } = match.record;
    try {
      await settleMatch(this.env.DB, match.record, Date.now());
      const matchmaker = this.env.MATCHMAKER.getByName(MATCHMAKER_NAME);
      await matchmaker.release(
        id,
        players.map((p) => p.id),
      );
    } catch (e) {
      console.error("settlement failed", e);
      await this.ctx.storage.setAlarm(Date.now() + SETTLE_RETRY_MS);
      return;
    }
    await this.store(match.settle(Date.now()));
  }

  private async dispose(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "closed");
    await this.ctx.storage.deleteAll();
  }

  private async load(): Promise<Match | null> {
    const record = await this.ctx.storage.get<MatchRecord>(RECORD_KEY);
    return record ? new Match(record, this.limits) : null;
  }

  private async store(match: Match): Promise<void> {
    await this.ctx.storage.put(RECORD_KEY, match.record);
    await this.ctx.storage.setAlarm(match.nextWakeUp(Date.now()));
  }

  private async save(match: Match): Promise<void> {
    await this.store(match);
    for (const seat of [0, 1] as const) {
      const sockets = this.openSockets(seat);
      if (sockets.length === 0) continue;
      const message = this.describe(match.record, seat);
      for (const ws of sockets) this.send(ws, message);
    }
  }

  private describe(record: MatchRecord, seat: Seat): MatchServerMessage {
    const { division, players, absentUntil, turnDeadline, end } = record;
    return {
      type: "state",
      view: this.rules.view(record.snapshot, seat),
      seat,
      division,
      players: [publicRating(players[0].rating), publicRating(players[1].rating)],
      connected: [absentUntil[0] === null, absentUntil[1] === null],
      remainingMs: Math.max(0, turnDeadline - Date.now()),
      result: end && { ...end, ratings: [publicRating(end.ratings[0]), publicRating(end.ratings[1])] },
    };
  }

  private openSockets(seat: Seat): WebSocket[] {
    return this.ctx.getWebSockets(String(seat)).filter(isOpen);
  }

  private send(ws: WebSocket, message: MatchServerMessage): void {
    ws.send(JSON.stringify(message));
  }
}
