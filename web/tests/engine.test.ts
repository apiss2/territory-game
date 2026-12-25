import { afterEach, describe, expect, it, vi } from "vitest";
import { WasmEngine, WorkerEngine, type Engine } from "../src/engine.js";
import type { WorkerRequest, WorkerResponse } from "../src/worker-handler.js";
import { FakeWorker, loadRealWasm, stubWasmFetch } from "./fixtures.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function expectPlayable(engine: Engine) {
  expect(await engine.newGame(42n, 0)).toMatchObject({ turn: 0, current: 0 });
  expect(await engine.play(0)).toMatchObject({ turn: 1, current: 1 });
  expect((await engine.cpu(0)).turn).toBe(2);
  await expect(engine.play(999999)).rejects.toThrow(/no legal move/);
}

describe("engine", () => {
  it("plays with real WASM and reports illegal moves", async () => {
    await expectPlayable(await loadRealWasm());
  });

  it("passes all 64 bits of the seed", async () => {
    const wasm = await loadRealWasm();
    const hands = async (seed: bigint) => JSON.stringify((await wasm.newGame(seed, 0)).hands);
    const seen = [1n, 1n << 32n, (1n << 32n) + 1n, (1n << 64n) - 1n].map(hands);
    expect(new Set(await Promise.all(seen)).size).toBe(4);
  });

  it("throws when WASM fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("err", { status: 500 })),
    );
    await expect(WasmEngine.load("pkg/missing.wasm")).rejects.toThrow(/500/);
  });

  it("plays through a worker and ignores unknown replies", async () => {
    const worker = new FakeWorker();
    const engine = new WorkerEngine(worker);
    await expectPlayable(engine);
    worker.responses.deliver({ id: 9999, error: "unknown" });
    worker.responses.deliver({ id: 9999, state: await engine.newGame(1n, 1) });
  });

  it("rejects pending calls when the worker crashes or fails to load", async () => {
    const worker = new FakeWorker();
    const engine = new WorkerEngine(worker);
    const pending = [engine.cpu(0), engine.play(0)];
    worker.crash("worker crashed");
    for (const call of pending) await expect(call).rejects.toThrow("worker crashed");
    await expect(engine.newGame(1n, 0)).rejects.toThrow("worker crashed");

    const silent = new FakeWorker();
    const idle = new WorkerEngine(silent);
    silent.crash();
    await expect(idle.newGame(1n, 0)).rejects.toThrow("Worker エラー");

    const broken = new FakeWorker(undefined, undefined, Promise.reject("string loader error"));
    await expect(new WorkerEngine(broken).cpu(0)).rejects.toThrow("string loader error");
  });

  it("starts the module worker by default", async () => {
    const constructed: unknown[][] = [];
    vi.stubGlobal(
      "Worker",
      class extends FakeWorker {
        constructor(...args: [URL, WorkerOptions]) {
          super(...args);
          constructed.push(args);
        }
      },
    );
    expect((await new WorkerEngine().newGame(1n, 0)).turn).toBe(0);
    expect((constructed[0][0] as URL).pathname).toMatch(/\/worker\.js$/);
    expect(constructed[0][1]).toEqual({ type: "module" });
  });

  it("answers requests in the worker entry point", async () => {
    const fetchMock = stubWasmFetch();
    const listeners: ((ev: MessageEvent<WorkerRequest>) => void)[] = [];
    const posted: WorkerResponse[] = [];
    vi.stubGlobal("addEventListener", (type: string, l: (ev: MessageEvent<WorkerRequest>) => void) => {
      if (type === "message") listeners.push(l);
    });
    vi.stubGlobal("postMessage", (m: WorkerResponse) => posted.push(m));
    vi.resetModules();
    await import("../src/worker.js");
    listeners[0]({ data: { id: 1, method: "newGame", args: [1n, 0] } } as MessageEvent<WorkerRequest>);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ id: 1, state: { turn: 0 } });
    expect(fetchMock.mock.calls[0][0]).toMatch(/tg_wasm\.wasm$/);
  });
});
