import type { Seat } from "./state.js";

interface WasmExports {
  memory: WebAssembly.Memory;
  tg_new(seedLo: number, seedHi: number, first: number): number;
  tg_play(id: number): number;
  tg_cpu(level: number): number;
  tg_state_for(viewer: number): number;
  tg_play_as(player: number, expectedTurn: number, id: number): number;
  tg_export(): number;
  tg_in_ptr(len: number): number;
  tg_import(len: number): number;
  tg_out_ptr(): number;
}

export class RuleError extends Error {}

export class WasmGame {
  readonly ex: WasmExports;

  constructor({ exports }: WebAssembly.Instance) {
    this.ex = exports as unknown as WasmExports;
  }

  start<T>(seed: bigint, first: Seat): T {
    return this.read(this.ex.tg_new(Number(seed & 0xffffffffn), Number(seed >> 32n), first));
  }

  read<T>(len: number): T {
    const bytes = new Uint8Array(this.ex.memory.buffer, this.ex.tg_out_ptr(), len);
    const reply = JSON.parse(new TextDecoder().decode(bytes));
    if ("error" in reply) throw new RuleError(reply.error);
    return reply;
  }
}
