import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeEngine, WasmEngine, WorkerEngine, createEngine, type WorkerClientPort } from "../src/engine.js";
import { attachWorker, type WorkerPort, type WorkerRequest, type WorkerResponse } from "../src/worker-handler.js";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pkg/tg_wasm.wasm");
const wasmBytes = fs.readFileSync(wasmPath);

function makeMemoryWorkerPair(): {
  client: WorkerClientPort;
  host: WorkerPort;
  emitError: (msg?: string) => void;
  sendRawResponse: (res: WorkerResponse) => void;
} {
  const hostListeners: Array<(ev: MessageEvent<WorkerRequest>) => void> = [];
  const clientMsgListeners: Array<(ev: MessageEvent<WorkerResponse>) => void> = [];
  const clientErrListeners: Array<(ev: { message?: string }) => void> = [];
  const host: WorkerPort = {
    addEventListener(type, listener) {
      if (type === "message") hostListeners.push(listener);
    },
    postMessage(msg) {
      queueMicrotask(() => {
        for (const l of clientMsgListeners) l({ data: msg } as MessageEvent<WorkerResponse>);
      });
    },
  };
  const client: WorkerClientPort = {
    addEventListener(type, listener) {
      if (type === "message") clientMsgListeners.push(listener as (ev: MessageEvent<WorkerResponse>) => void);
      else if (type === "error") clientErrListeners.push(listener as (ev: { message?: string }) => void);
    },
    postMessage(msg) {
      queueMicrotask(() => {
        for (const l of hostListeners) l({ data: msg } as MessageEvent<WorkerRequest>);
      });
    },
  };
  return {
    client,
    host,
    emitError: (message) => {
      for (const l of clientErrListeners) l({ message });
    },
    sendRawResponse: (res) => {
      for (const l of clientMsgListeners) l({ data: res } as MessageEvent<WorkerResponse>);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.__tgBridge;
  history.replaceState(null, "", "/");
});

describe("engine", () => {
  it("loads real WASM and runs newGame, state, play, cpu, and error handling", async () => {
    const fetchMock = vi.fn(async () => new Response(wasmBytes, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const engine = await WasmEngine.load();
    expect(fetchMock).toHaveBeenCalledWith("pkg/tg_wasm.wasm");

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

  it("runs real WASM inside WorkerEngine + attachWorker and handles errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(wasmBytes, { status: 200 })),
    );
    const pair = makeMemoryWorkerPair();
    attachWorker(pair.host, () => WasmEngine.load());
    const engine = new WorkerEngine(pair.client);

    const s0 = await engine.newGame(42, 0);
    expect(s0.turn).toBe(0);
    expect((await engine.state()).turn).toBe(0);
    expect((await engine.play(0)).turn).toBe(1);
    expect((await engine.cpu(0)).turn).toBe(2);
    await expect(engine.play(999999)).rejects.toThrow(/no legal move/);

    pair.sendRawResponse({ id: 9999, state: s0 });

    const pErr = engine.state();
    pair.emitError("worker crashed");
    await expect(pErr).rejects.toThrow("worker crashed");

    const pErrDefault = engine.state();
    pair.emitError();
    await expect(pErrDefault).rejects.toThrow("Worker エラー");

    const pairFail = makeMemoryWorkerPair();
    attachWorker(pairFail.host, async () => {
      throw "string loader error";
    });
    const failEngine = new WorkerEngine(pairFail.client);
    await expect(failEngine.state()).rejects.toThrow("string loader error");
  });

  it("creates WorkerEngine by default in createEngine and boots worker entrypoint", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(wasmBytes, { status: 200 })),
    );
    const constructed: { url: URL; opts: WorkerOptions }[] = [];
    class FakeWorker {
      private readonly pair = makeMemoryWorkerPair();
      constructor(url: URL, opts: WorkerOptions) {
        constructed.push({ url, opts });
        attachWorker(this.pair.host, () => WasmEngine.load());
      }
      addEventListener(type: string, listener: EventListener) {
        this.pair.client.addEventListener(type as "message", listener as never);
      }
      postMessage(msg: WorkerRequest) {
        this.pair.client.postMessage(msg);
      }
    }
    vi.stubGlobal("Worker", FakeWorker);

    const engine = await createEngine();
    expect(engine).toBeInstanceOf(WorkerEngine);
    expect(constructed[0].url.pathname).toMatch(/\/worker\.js$/);
    expect(constructed[0].opts).toEqual({ type: "module" });
    expect((await engine.newGame(1, 0)).turn).toBe(0);

    const fetchMock2 = vi.fn(async () => new Response(wasmBytes, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock2);
    const msgListeners: Array<(ev: MessageEvent<WorkerRequest>) => void> = [];
    const posted: WorkerResponse[] = [];
    vi.stubGlobal("addEventListener", (t: string, l: (ev: MessageEvent<WorkerRequest>) => void) => {
      if (t === "message") msgListeners.push(l);
    });
    vi.stubGlobal("postMessage", (m: WorkerResponse) => posted.push(m));
    vi.resetModules();
    await import("../src/worker.js");
    msgListeners[0]({ data: { id: 1, op: "newGame", seed: 1, first: 0 } } as MessageEvent<WorkerRequest>);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect("state" in posted[0]).toBe(true);
    expect(String(fetchMock2.mock.calls[0][0])).toMatch(/tg_wasm\.wasm$/);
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
