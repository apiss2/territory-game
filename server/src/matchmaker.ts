import { DurableObject } from "cloudflare:workers";
import {
  CLOSE_REPLACED,
  DIVISIONS,
  SOCKET_PROTOCOL,
  type Division,
  type QueueServerMessage,
} from "../../web/src/protocol.js";
import { pairUp, type Waiting } from "./queue.js";

export const MATCHMAKER_NAME = "global";

const RETRY_MS = 2_000;

interface Entry extends Waiting {
  division: Division;
}

interface Attachment extends Entry {
  matched: boolean;
}

interface Candidate extends Entry {
  socket: WebSocket;
}

function activeKey(playerId: string): string {
  return `active:${playerId}`;
}

function attachmentOf(ws: WebSocket): Attachment {
  return ws.deserializeAttachment() as Attachment;
}

function mark({ socket, playerId, division, rating, joinedAt }: Candidate, matched: boolean): void {
  socket.serializeAttachment({ playerId, division, rating, joinedAt, matched } satisfies Attachment);
}

export class MatchmakerDO extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const playerId = request.headers.get("x-player-id")!;
    const division = request.headers.get("x-division") as Division;
    const rating = Number(request.headers.get("x-player-rating"));
    const activeMatch = await this.findActiveMatch(playerId);

    for (const old of this.ctx.getWebSockets(playerId)) old.close(CLOSE_REPLACED, "replaced");
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [playerId]);
    const candidate: Candidate = { socket: server, playerId, division, rating, joinedAt: Date.now() };
    mark(candidate, activeMatch !== null);
    if (activeMatch !== null) this.notify(server, activeMatch);
    else await this.matchWaiting();
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "sec-websocket-protocol": SOCKET_PROTOCOL },
    });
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
    return this.ctx
      .getWebSockets()
      .filter((socket) => socket.readyState === WebSocket.OPEN && !attachmentOf(socket).matched)
      .map((socket) => {
        const { playerId, division, rating, joinedAt } = attachmentOf(socket);
        return { socket, playerId, division, rating, joinedAt };
      });
  }

  private async matchWaiting(): Promise<void> {
    const waiting = this.waiting();
    const pairs = DIVISIONS.flatMap((division) =>
      pairUp(
        waiting.filter((c) => c.division === division),
        Date.now(),
      ),
    );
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
    if (ws.readyState !== WebSocket.OPEN) return;
    const message: QueueServerMessage = { type: "matched", matchId };
    ws.send(JSON.stringify(message));
    ws.close(1000, "matched");
  }
}
