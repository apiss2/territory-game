import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeEngine, WasmEngine, createEngine } from "../src/engine.js";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pkg/tg_wasm.wasm");
const wasmBytes = fs.readFileSync(wasmPath);

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.__tgBridge;
  history.replaceState(null, "", "/");
});

describe("engine", () => {
  it("loads real WASM and runs newGame, state, play, cpu, and error handling", async () => {
    const fetchMock = vi.fn(async () => new Response(wasmBytes, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const engine = await createEngine();
    expect(fetchMock).toHaveBeenCalledWith("pkg/tg_wasm.wasm");
    expect(engine).toBeInstanceOf(WasmEngine);

    const s0 = await engine.newGame(42, 0);
    expect(s0.turn).toBe(0);
    expect(s0.current).toBe(0);

    const sSame = await engine.state();
    expect(sSame.turn).toBe(0);

    const s1 = await engine.play(0);
    expect(s1.turn).toBe(1);
    expect(s1.current).toBe(1);

    const s2 = await engine.cpu(0);
    expect(s2.turn).toBe(2);

    await expect(engine.play(999999)).rejects.toThrow(/no legal move/);
  });

  it("throws when WASM fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("err", { status: 500 })),
    );
    await expect(WasmEngine.load("pkg/missing.wasm")).rejects.toThrow(/500/);
  });

  it("supports BridgeEngine and rejects when bridge is missing or returns error", async () => {
    history.replaceState(null, "", "/?engine=bridge");
    const engine = await createEngine();
    expect(engine).toBeInstanceOf(BridgeEngine);

    await expect(engine.state()).rejects.toThrow("__tgBridge が定義されていません");

    const calls: string[] = [];
    window.__tgBridge = async (cmd: string) => {
      calls.push(cmd);
      if (cmd === "play 99") return JSON.stringify({ error: "bad id" });
      if (cmd === "play 98") return "null";
      if (cmd === "play 97") return '"ok"';
      return JSON.stringify({ turn: 1 });
    };

    await engine.newGame(7, 1);
    await engine.state();
    await engine.play(0);
    await engine.cpu(2);
    expect(calls).toEqual(["new 7 1", "state", "play 0", "cpu 2"]);
    await expect(engine.play(99)).rejects.toThrow("bad id");
    expect(await engine.play(98)).toBeNull();
    expect(await engine.play(97)).toBe("ok");
  });
});
