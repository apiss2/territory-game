import type { Seat } from "../../web/src/protocol.js";
import type { PlayerView } from "../../web/src/state.js";
import wasmModule from "../../web/pkg/tg_wasm.wasm";

interface WasmExports {
  memory: WebAssembly.Memory;
  tg_new(seedLo: number, seedHi: number, first: number): number;
  tg_state_for(viewer: number): number;
  tg_play_as(player: number, expectedTurn: number, id: number): number;
  tg_export(): number;
  tg_in_ptr(len: number): number;
  tg_import(len: number): number;
  tg_out_ptr(): number;
}

export class RuleError extends Error {}

export class GameRules {
  private readonly ex = new WebAssembly.Instance(wasmModule, {}).exports as unknown as WasmExports;
  private loaded: string | null = null;

  create(seed: bigint, first: Seat): string {
    this.ex.tg_new(Number(seed & 0xffffffffn), Number((seed >> 32n) & 0xffffffffn), first);
    return this.export();
  }

  view(snapshot: string, viewer: Seat): PlayerView {
    this.load(snapshot);
    return this.read<PlayerView>(this.ex.tg_state_for(viewer));
  }

  play(snapshot: string, player: Seat, turn: number, id: number): string {
    this.load(snapshot);
    this.read(this.ex.tg_play_as(player, turn, id));
    return this.export();
  }

  private export(): string {
    this.loaded = this.read<{ snapshot: string }>(this.ex.tg_export()).snapshot;
    return this.loaded;
  }

  private load(snapshot: string): void {
    if (snapshot === this.loaded) return;
    const bytes = new TextEncoder().encode(snapshot);
    const ptr = this.ex.tg_in_ptr(bytes.length);
    new Uint8Array(this.ex.memory.buffer, ptr, bytes.length).set(bytes);
    this.read(this.ex.tg_import(bytes.length));
    this.loaded = snapshot;
  }

  private read<T>(len: number): T {
    const bytes = new Uint8Array(this.ex.memory.buffer, this.ex.tg_out_ptr(), len);
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if ("error" in value) throw new RuleError(value.error);
    return value;
  }
}
