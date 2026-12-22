import wasmModule from "../../web/pkg/tg_wasm.wasm";
import type { PlayerView, Seat } from "../../web/src/state.js";
import { WasmGame } from "../../web/src/wasm.js";

export class GameRules {
  private readonly game = new WasmGame(new WebAssembly.Instance(wasmModule, {}));
  private loaded: string | null = null;

  create(seed: bigint, first: Seat): string {
    this.game.start(seed, first);
    return this.export();
  }

  view(snapshot: string, viewer: Seat): PlayerView {
    this.load(snapshot);
    return this.game.read(this.game.ex.tg_state_for(viewer));
  }

  play(snapshot: string, player: Seat, turn: number, id: number): string {
    this.load(snapshot);
    this.game.read(this.game.ex.tg_play_as(player, turn, id));
    return this.export();
  }

  private export(): string {
    const { snapshot } = this.game.read<{ snapshot: string }>(this.game.ex.tg_export());
    this.loaded = snapshot;
    return snapshot;
  }

  private load(snapshot: string): void {
    if (snapshot === this.loaded) return;
    const { ex } = this.game;
    const bytes = new TextEncoder().encode(snapshot);
    const ptr = ex.tg_in_ptr(bytes.length);
    new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
    this.game.read(ex.tg_import(bytes.length));
    this.loaded = snapshot;
  }
}
