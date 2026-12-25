import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import { WasmEngine, type WorkerClientPort } from "../src/engine.js";
import type { PvpClient, PvpEvent } from "../src/pvp-client.js";
import type { Division, MatchStateMessage } from "../src/protocol.js";
import type { Card, LegalMove } from "../src/state.js";
import { attachWorker, type WorkerPort, type WorkerRequest, type WorkerResponse } from "../src/worker-handler.js";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pkg/tg_wasm.wasm");
const wasmBytes = fs.readFileSync(wasmPath);

export function stubWasmFetch() {
  const fetchMock = vi.fn(async (_url: string) => new Response(wasmBytes, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

export function loadRealWasm(): Promise<WasmEngine> {
  stubWasmFetch();
  return WasmEngine.load("pkg/tg_wasm.wasm");
}

class Channel<M> {
  private readonly listeners: ((ev: MessageEvent<M>) => void)[] = [];
  listen(listener: (ev: MessageEvent<M>) => void) {
    this.listeners.push(listener);
  }
  deliver(data: M) {
    this.listeners.forEach((l) => l({ data } as MessageEvent<M>));
  }
}

export class FakeWorker implements WorkerClientPort {
  private readonly requests = new Channel<WorkerRequest>();
  readonly responses = new Channel<WorkerResponse>();
  private readonly errorListeners: ((ev: { message?: string }) => void)[] = [];

  constructor(_url?: URL, _options?: WorkerOptions, loading: Promise<WasmEngine> = loadRealWasm()) {
    const host: WorkerPort = {
      addEventListener: (_type, listener) => this.requests.listen(listener),
      postMessage: (message) => queueMicrotask(() => this.responses.deliver(message)),
    };
    attachWorker(host, loading);
  }

  addEventListener(type: "message" | "error", listener: (ev: never) => void) {
    if (type === "message") this.responses.listen(listener as (ev: MessageEvent<WorkerResponse>) => void);
    else this.errorListeners.push(listener as (ev: { message?: string }) => void);
  }

  postMessage(message: WorkerRequest) {
    queueMicrotask(() => this.requests.deliver(message));
  }

  crash(message?: string) {
    this.errorListeners.forEach((l) => l({ message }));
  }
}

export function makeRoot(): HTMLElement {
  document.body.innerHTML = '<div id="app"></div>';
  return document.getElementById("app")!;
}

export function choose(root: HTMLElement, ...ids: string[]) {
  for (const id of ids) root.querySelector<HTMLInputElement>(`#${id}`)!.click();
}

export function selectMove(root: HTMLElement, move: LegalMove, hand: Card[]) {
  const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!;
  button(`#hand .card[data-idx="${move.i}"]`).click();
  button(`#hand .card[data-idx="${move.j}"]`).click();
  if (move.form === 2) button("#axis-toggle").click();
  if (move.form === 1) button("#recip-toggle").click();
  for (const [key, card] of [
    ["sa", hand[move.i]],
    ["sb", hand[move.j]],
  ] as const) {
    const current = Number(button(`#${key}-toggle`).getAttribute("data-sign"));
    if (card.value !== 0 && current !== move[key]) button(`#${key}-toggle`).click();
  }
}

export function idlePvp() {
  const listeners = new Set<(e: PvpEvent) => void>();
  const emit = (e: PvpEvent) => listeners.forEach((l) => l(e));
  return {
    subscribe: vi.fn((l: (e: PvpEvent) => void) => {
      listeners.add(l);
    }),
    search: vi.fn(async (division: Division) =>
      emit({ type: "status", status: { phase: "searching", division, standing: null } }),
    ),
    leave: vi.fn(() => emit({ type: "status", status: { phase: "idle" } })),
    play: vi.fn(),
    resign: vi.fn(),
    emit,
  } satisfies PvpClient & { emit: (e: PvpEvent) => void };
}

const MOVE: LegalMove = {
  id: 5,
  i: 0,
  j: 1,
  form: 0,
  sa: 1,
  sb: 1,
  label: "y = 2x + 3",
  x1: -6.5,
  y1: -10,
  x2: 3.5,
  y2: 10,
};

export function matchState(
  overrides: Partial<Omit<MatchStateMessage, "view">> & { view?: Partial<MatchStateMessage["view"]> } = {},
): MatchStateMessage {
  const { view, ...rest } = overrides;
  return {
    type: "state",
    seat: 1,
    division: "plain",
    players: [
      { rating: 1600.4, rd: 80 },
      { rating: 1500.4, rd: 90 },
    ],
    connected: [true, true],
    remainingMs: 60_000,
    result: null,
    view: {
      viewer: 1,
      rules: { turns: 16 },
      turn: 1,
      current: 1,
      first: 0,
      over: false,
      deckCount: 38,
      hand: [
        { rank: 2, label: "2", suit: "♠", value: 2 },
        { rank: 3, label: "3", suit: "♥", value: 3 },
      ],
      oppHandCount: 6,
      segments: [{ owner: 0, x1: -10, y1: 0, x2: 10, y2: 0, label: "y = 0", turn: 0 }],
      claims: [],
      scores: [4, 0],
      scoresExact: ["4", "0"],
      legal: [MOVE],
      history: [],
      winner: null,
      ...view,
    },
    ...rest,
  };
}
