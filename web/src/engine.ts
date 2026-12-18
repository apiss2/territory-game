export interface Card {
  rank: number;
  label: string;
  suit: string;
  value: number;
}

export interface Segment {
  owner: 0 | 1;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
  turn: number;
}

export interface Claim {
  owner: 0 | 1;
  area: number;
  areaExact: string;
  turn: number;
  rings: [number, number][][];
}

export interface LegalMove {
  id: number;
  i: number;
  j: number;
  form: 0 | 1 | 2;
  sa: 1 | -1;
  sb: 1 | -1;
  label: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  gain: number;
}

export type HistoryEntry =
  | { type: "play"; player: 0 | 1; label: string; cards: string[]; gained: number }
  | { type: "pass"; player: 0 | 1 };

export interface State {
  rules: { turns: number };
  turn: number;
  current: 0 | 1;
  first: 0 | 1;
  over: boolean;
  deckCount: number;
  hands: [Card[], Card[]];
  segments: Segment[];
  claims: Claim[];
  scores: [number, number];
  scoresExact: [string, string];
  legal: LegalMove[];
  history: HistoryEntry[];
  winner: 0 | 1 | -1 | null;
}

export interface Engine {
  newGame(seed: bigint | number, first: 0 | 1): Promise<State>;
  state(): Promise<State>;
  play(id: number): Promise<State>;
  cpu(level: 0 | 1 | 2): Promise<State>;
}

function parseState(text: string): State {
  const obj = JSON.parse(text);
  if (obj && typeof obj === "object" && "error" in obj) {
    throw new Error(String(obj.error));
  }
  return obj as State;
}

interface WasmExports {
  memory: WebAssembly.Memory;
  tg_new(seedLo: number, seedHi: number, first: number): number;
  tg_state(): number;
  tg_play(id: number): number;
  tg_cpu(level: number): number;
  tg_out_ptr(): number;
}

export class WasmEngine implements Engine {
  private constructor(private readonly ex: WasmExports) {}

  static async load(url = "pkg/tg_wasm.wasm"): Promise<WasmEngine> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`WASM の取得に失敗しました: ${res.status}`);
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
    return new WasmEngine(instance.exports as unknown as WasmExports);
  }

  private read(len: number): State {
    const bytes = new Uint8Array(this.ex.memory.buffer, this.ex.tg_out_ptr(), len);
    return parseState(new TextDecoder().decode(bytes));
  }

  async newGame(seed: bigint | number, first: 0 | 1): Promise<State> {
    const s = BigInt.asUintN(64, BigInt(seed));
    const lo = Number(s & 0xffffffffn);
    const hi = Number(s >> 32n);
    return this.read(this.ex.tg_new(lo, hi, first));
  }

  async state(): Promise<State> {
    return this.read(this.ex.tg_state());
  }

  async play(id: number): Promise<State> {
    return this.read(this.ex.tg_play(id));
  }

  async cpu(level: 0 | 1 | 2): Promise<State> {
    return this.read(this.ex.tg_cpu(level));
  }
}

declare global {
  interface Window {
    __tgBridge?: (cmd: string) => Promise<string>;
    __tgState?: State;
  }
}

export class BridgeEngine implements Engine {
  private async call(cmd: string): Promise<State> {
    if (!window.__tgBridge) throw new Error("__tgBridge が定義されていません");
    return parseState(await window.__tgBridge(cmd));
  }

  newGame(seed: bigint | number, first: 0 | 1): Promise<State> {
    return this.call(`new ${BigInt.asUintN(64, BigInt(seed))} ${first}`);
  }

  state(): Promise<State> {
    return this.call("state");
  }

  play(id: number): Promise<State> {
    return this.call(`play ${id}`);
  }

  cpu(level: 0 | 1 | 2): Promise<State> {
    return this.call(`cpu ${level}`);
  }
}

export async function createEngine(): Promise<Engine> {
  if (new URLSearchParams(location.search).get("engine") === "bridge") {
    return new BridgeEngine();
  }
  return WasmEngine.load();
}
