import type { Level, Seat, State } from "./state.js";
import { WasmGame } from "./wasm.js";
import type { EngineCall, WorkerRequest, WorkerResponse } from "./worker-handler.js";

export interface Engine {
  newGame(seed: bigint, first: Seat): Promise<State>;
  play(id: number): Promise<State>;
  cpu(level: Level): Promise<State>;
}

export class WasmEngine implements Engine {
  private constructor(private readonly game: WasmGame) {}

  static async load(url: string): Promise<WasmEngine> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`WASM の取得に失敗しました: ${res.status}`);
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
    return new WasmEngine(new WasmGame(instance));
  }

  async newGame(seed: bigint, first: Seat): Promise<State> {
    return this.game.start(seed, first);
  }

  async play(id: number): Promise<State> {
    return this.game.read(this.game.ex.tg_play(id));
  }

  async cpu(level: Level): Promise<State> {
    return this.game.read(this.game.ex.tg_cpu(level));
  }
}

export interface WorkerClientPort {
  addEventListener(type: "message", listener: (ev: MessageEvent<WorkerResponse>) => void): void;
  addEventListener(type: "error", listener: (ev: { message?: string }) => void): void;
  postMessage(msg: WorkerRequest): void;
}

export class WorkerEngine implements Engine {
  private nextId = 1;
  private failure: Error | null = null;
  private readonly pending = new Map<number, { resolve: (s: State) => void; reject: (e: Error) => void }>();

  constructor(
    private readonly worker: WorkerClientPort = new Worker(new URL("./worker.js", import.meta.url), { type: "module" }),
  ) {
    worker.addEventListener("message", ({ data }) => {
      const entry = this.pending.get(data.id);
      this.pending.delete(data.id);
      if ("error" in data) entry?.reject(new Error(data.error));
      else entry?.resolve(data.state);
    });
    worker.addEventListener("error", (ev) => {
      const failure = new Error(ev.message || "Worker エラー");
      this.failure = failure;
      for (const entry of this.pending.values()) entry.reject(failure);
      this.pending.clear();
    });
  }

  private call(call: EngineCall): Promise<State> {
    if (this.failure) return Promise.reject(this.failure);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...call, id });
    });
  }

  newGame(...args: Parameters<Engine["newGame"]>): Promise<State> {
    return this.call({ method: "newGame", args });
  }

  play(...args: Parameters<Engine["play"]>): Promise<State> {
    return this.call({ method: "play", args });
  }

  cpu(...args: Parameters<Engine["cpu"]>): Promise<State> {
    return this.call({ method: "cpu", args });
  }
}
