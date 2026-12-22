import { DurableObject } from "cloudflare:workers";
import { DIVISIONS, type Division, type QueueServerMessage } from "../../web/src/protocol.js";
import { pairUp, type Waiting } from "./queue.js";
import { PLAYER_HEADERS, acceptSocket, isOpen } from "./sockets.js";

export const MATCHMAKER_NAME = "global";

const RETRY_MS = 2_000;

interface Attachment extends Waiting {
  division: Division;
  matched: boolean;
}

interface Candidate extends Attachment {
  socket: WebSocket;
}

function activeKey(playerId: string): string {
  return `active:${playerId}`;
}

function mark({ socket, ...entry }: Candidate, matched: boolean): void {
  socket.serializeAttachment({ ...entry, matched } satisfies Attachment);
}

export class MatchmakerDO extends DurableObject<Env> {
  async fetch({ headers }: Request): Promise<Response> {
    const playerId = headers.get(PLAYER_HEADERS.id)!;
    const activeMatch = await this.findActiveMatch(playerId);
    const { socket, response } = acceptSocket(this.ctx, playerId, {
      playerId,
      division: headers.get(PLAYER_HEADERS.division) as Division,
      rating: Number(headers.get(PLAYER_HEADERS.rating)),
      joinedAt: Date.now(),
      matched: activeMatch !== null,
    } satisfies Attachment);
    if (activeMatch !== null) this.notify(socket, activeMatch);
    else await this.matchWaiting();
    return response;
  }

  async release(matchId: string, playerIds: string[]): Promise<void> {
    for (const playerId of playerIds) {
      const key = activeKey(playerId);
      if ((await this.ctx.storage.get<string>(key)) === matchId) await this.ctx.storage.delete(key);
    }
  }

  async alarm(): Promise<void> {
    await this.matchWaiting();
  }

  async webSocketMessage(ws: WebSocket): Promise<void> {
    ws.close(1008, "unexpected message");
  }

  private async findActiveMatch(playerId: string): Promise<string | null> {
    const matchId = await this.ctx.storage.get<string>(activeKey(playerId));
    if (matchId === undefined) return null;
    if (await this.env.MATCH.getByName(matchId).isOpen()) return matchId;
    await this.ctx.storage.delete(activeKey(playerId));
    return null;
  }

  private waiting(): Candidate[] {
    const open = this.ctx.getWebSockets().filter(isOpen);
    const candidates = open.map((socket) => ({ socket, ...(socket.deserializeAttachment() as Attachment) }));
    return candidates.filter((c) => !c.matched);
  }

  private async matchWaiting(): Promise<void> {
    const waiting = this.waiting();
    const inDivision = (division: Division) => waiting.filter((c) => c.division === division);
    const pairs = DIVISIONS.flatMap((division) => pairUp(inDivision(division), Date.now()));
    for (const pair of pairs) pair.forEach((c) => mark(c, true));
    await Promise.all(pairs.map((pair) => this.open(pair)));
    if (this.waiting().length > 1) await this.ctx.storage.setAlarm(Date.now() + RETRY_MS);
  }

  private async open(pair: [Candidate, Candidate]): Promise<void> {
    const matchId = crypto.randomUUID();
    const seats = crypto.getRandomValues(new Uint8Array(1))[0] % 2 === 0 ? pair : [pair[1], pair[0]];
    const playerIds: [string, string] = [seats[0].playerId, seats[1].playerId];
    try {
      await this.env.MATCH.getByName(matchId).start(matchId, pair[0].division, playerIds);
    } catch (e) {
      console.error("match start failed", e);
      pair.forEach((c) => mark(c, false));
      return;
    }
    await this.ctx.storage.put(Object.fromEntries(playerIds.map((id) => [activeKey(id), matchId])));
    pair.forEach((c) => this.notify(c.socket, matchId));
  }

  private notify(ws: WebSocket, matchId: string): void {
    if (!isOpen(ws)) return;
    const message: QueueServerMessage = { type: "matched", matchId };
    ws.send(JSON.stringify(message));
    ws.close(1000, "matched");
  }
}
