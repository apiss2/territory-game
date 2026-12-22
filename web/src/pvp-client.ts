import {
  CLOSE_REPLACED,
  SOCKET_PROTOCOL,
  type ClientMessage,
  type Division,
  type MatchServerMessage,
  type MatchStateMessage,
  type Profile,
  type QueueServerMessage,
  type Registration,
  type Standing,
} from "./protocol.js";

export type PvpStatus =
  | { phase: "idle" }
  | { phase: "searching"; division: Division; standing: Standing | null }
  | { phase: "playing"; match: MatchStateMessage; online: boolean; deadline: number }
  | { phase: "finished"; match: MatchStateMessage }
  | { phase: "failed"; message: string };

export type PvpEvent = { type: "status"; status: PvpStatus } | { type: "rejected"; code: string };

export interface PvpClient {
  subscribe(listener: (event: PvpEvent) => void): () => void;
  search(division: Division): Promise<void>;
  leave(): void;
  play(turn: number, id: number): void;
  resign(): void;
}

const TOKEN_KEY = "tg.token";
const RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 5000, 5000, 5000, 5000, 5000];

interface Session {
  token: string;
  profile: Profile;
}

export class PlayerApi {
  constructor(
    private readonly serverUrl: string,
    private readonly storage: Pick<Storage, "getItem" | "setItem">,
  ) {}

  async signIn(): Promise<Session> {
    const token = this.storage.getItem(TOKEN_KEY);
    const profile = token && (await this.fetchProfile(token));
    return token && profile ? { token, profile } : this.register();
  }

  private async fetchProfile(token: string): Promise<Profile | null> {
    const res = await fetch(`${this.serverUrl}/api/me`, { headers: { authorization: `Bearer ${token}` } });
    if (res.status === 401) return null;
    if (!res.ok) throw new Error(`プレイヤー情報の取得に失敗しました: ${res.status}`);
    return res.json();
  }

  private async register(): Promise<Session> {
    const res = await fetch(`${this.serverUrl}/api/me`, { method: "POST" });
    if (!res.ok) throw new Error(`プレイヤー登録に失敗しました: ${res.status}`);
    const { token, player }: Registration = await res.json();
    this.storage.setItem(TOKEN_KEY, token);
    return { token, profile: player };
  }
}

export class WsEngine implements PvpClient {
  private status: PvpStatus = { phase: "idle" };
  private readonly listeners = new Set<(event: PvpEvent) => void>();
  private socket: WebSocket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private searchId = 0;

  constructor(
    private readonly serverUrl: string,
    private readonly api: PlayerApi,
  ) {}

  subscribe(listener: (event: PvpEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async search(division: Division): Promise<void> {
    this.disconnect();
    this.attempts = 0;
    const id = this.searchId;
    this.setStatus({ phase: "searching", division, standing: null });
    try {
      const { token, profile } = await this.api.signIn();
      if (id !== this.searchId) return;
      this.setStatus({ phase: "searching", division, standing: profile[division] });
      this.joinQueue(division, token);
    } catch (e) {
      if (id === this.searchId) this.fail(e instanceof Error ? e.message : String(e));
    }
  }

  leave(): void {
    this.disconnect();
    this.setStatus({ phase: "idle" });
  }

  play(turn: number, id: number): void {
    this.send({ type: "play", turn, id });
  }

  resign(): void {
    this.send({ type: "resign" });
  }

  private joinQueue(division: Division, token: string): void {
    this.open(`/api/matchmake/${division}`, token, {
      onMessage: (message: QueueServerMessage) => {
        this.attempts = 0;
        this.joinMatch(message.matchId, token);
      },
      onLost: () => this.retry(() => this.joinQueue(division, token)),
    });
  }

  private joinMatch(matchId: string, token: string): void {
    this.open(`/api/match/${matchId}`, token, {
      onMessage: (message: MatchServerMessage) => this.receive(message),
      onLost: () => {
        if (this.status.phase === "playing") this.setStatus({ ...this.status, online: false });
        this.retry(() => this.joinMatch(matchId, token));
      },
    });
  }

  private receive(message: MatchServerMessage): void {
    this.attempts = 0;
    if (message.type === "error") {
      this.emit({ type: "rejected", code: message.code });
    } else if (message.result) {
      this.disconnect();
      this.setStatus({ phase: "finished", match: message });
    } else {
      this.setStatus({ phase: "playing", match: message, online: true, deadline: Date.now() + message.remainingMs });
    }
  }

  private open<M>(path: string, token: string, on: { onMessage: (message: M) => void; onLost: () => void }): void {
    this.disconnect();
    const socket = new WebSocket(this.serverUrl.replace(/^http/, "ws") + path, [SOCKET_PROTOCOL, token]);
    this.socket = socket;
    socket.addEventListener("message", (ev) => {
      if (this.socket === socket) on.onMessage(JSON.parse(ev.data));
    });
    socket.addEventListener("close", (ev) => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (ev.code === CLOSE_REPLACED) this.fail("別の画面で対人戦が開かれました");
      else on.onLost();
    });
  }

  private retry(connect: () => void): void {
    if (this.attempts >= RETRY_DELAYS_MS.length) {
      this.fail("サーバに接続できません");
      return;
    }
    this.retryTimer = setTimeout(connect, RETRY_DELAYS_MS[this.attempts++]);
  }

  private send(message: ClientMessage): void {
    if (this.status.phase === "playing" && this.status.online) this.socket!.send(JSON.stringify(message));
  }

  private disconnect(): void {
    this.searchId++;
    clearTimeout(this.retryTimer);
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private fail(message: string): void {
    this.disconnect();
    this.setStatus({ phase: "failed", message });
  }

  private setStatus(status: PvpStatus): void {
    this.status = status;
    this.emit({ type: "status", status });
  }

  private emit(event: PvpEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

export function createPvpClient(): PvpClient {
  const serverUrl = document.querySelector<HTMLMetaElement>('meta[name="tg-server"]')!.content;
  return new WsEngine(serverUrl, new PlayerApi(serverUrl, localStorage));
}
