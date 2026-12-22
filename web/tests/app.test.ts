import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { boot, mountApp } from "../src/app.js";
import { WasmEngine, type Engine } from "../src/engine.js";
import type { State } from "../src/state.js";
import { idlePvp } from "./fixtures.js";
import { attachWorker, type WorkerPort, type WorkerRequest, type WorkerResponse } from "../src/worker-handler.js";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pkg/tg_wasm.wasm");
const wasmBytes = fs.readFileSync(wasmPath);

async function loadRealWasm(): Promise<WasmEngine> {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(wasmBytes, { status: 200 })),
  );
  return WasmEngine.load();
}

function makeRoot(): HTMLElement {
  document.body.innerHTML = '<div id="app"></div>';
  return document.getElementById("app")!;
}

function selectForm(root: HTMLElement, form: 0 | 1 | 2) {
  if (form === 2) (root.querySelector("#axis-toggle") as HTMLButtonElement).click();
  else if (form === 1) (root.querySelector("#recip-toggle") as HTMLButtonElement).click();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("app", () => {
  it("plays a full game using real WASM without CPU hand display", async () => {
    const wasm = await loadRealWasm();
    const root = makeRoot();
    let lastState: State | null = null;
    const engine: Engine = {
      async newGame(seed, first) {
        lastState = await wasm.newGame(seed, first);
        return lastState;
      },
      state: () => wasm.state(),
      async play(id) {
        lastState = await wasm.play(id);
        return lastState;
      },
      async cpu(level) {
        lastState = await wasm.cpu(level);
        return lastState;
      },
    };

    const handle = mountApp(root, engine, idlePvp(), { cpuDelayMs: 0, random: () => 0, seed: () => 42n });
    await handle.ready;

    expect(root.querySelector("#board-svg")).not.toBeNull();
    expect(root.querySelector("#opp-hand")).toBeNull();
    expect(root.querySelectorAll("#hand .card")).toHaveLength(6);
    expect((root.querySelector("#guide") as HTMLInputElement).checked).toBe(false);
    expect(root.querySelector("#settings")?.classList.contains("open")).toBe(false);
    expect(root.querySelector("#settings-toggle")?.getAttribute("aria-expanded")).toBe("false");

    (root.querySelector("#settings-toggle") as HTMLButtonElement).click();
    expect(root.querySelector("#settings")?.classList.contains("open")).toBe(true);
    expect(root.querySelector("#settings-toggle")?.getAttribute("aria-expanded")).toBe("true");
    (root.querySelector("#settings-toggle") as HTMLButtonElement).click();
    expect(root.querySelector("#settings")?.classList.contains("open")).toBe(false);

    const levelSel = root.querySelector("#level") as HTMLSelectElement;
    levelSel.value = "0";
    levelSel.dispatchEvent(new Event("change"));

    const firstSel = root.querySelector("#first") as HTMLSelectElement;
    firstSel.value = "cpu";
    (root.querySelector("#settings-toggle") as HTMLButtonElement).click();
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    expect(root.querySelector("#settings")?.classList.contains("open")).toBe(false);
    await vi.waitFor(() => {
      expect(window.__tgState?.turn).toBeGreaterThanOrEqual(1);
    });

    while (window.__tgState && !window.__tgState.over) {
      const st = window.__tgState;
      if (st.current !== 0) {
        await new Promise((r) => setTimeout(r, 5));
        continue;
      }
      const m = st.legal.reduce((a, b) => (b.gain > a.gain ? b : a));
      const c0 = root.querySelector(`#hand .card[data-idx="${m.i}"]`) as HTMLButtonElement;
      const c1 = root.querySelector(`#hand .card[data-idx="${m.j}"]`) as HTMLButtonElement;
      c0.click();
      c1.click();
      selectForm(root, m.form);

      for (const [key, sign, card] of [
        ["sa", m.sa, st.hands[0][m.i]],
        ["sb", m.sb, st.hands[0][m.j]],
      ] as const) {
        if (card.value === 0) continue;
        const btn = root.querySelector(`#${key}-toggle`) as HTMLButtonElement;
        if (Number(btn.getAttribute("data-sign")) !== sign) {
          btn.click();
        }
      }

      const playBtn = root.querySelector("#play-btn") as HTMLButtonElement;
      expect(playBtn.disabled).toBe(false);
      playBtn.click();
      await vi.waitFor(() => {
        expect(window.__tgState!.turn > st.turn || window.__tgState!.over).toBe(true);
      });
    }

    const fin = window.__tgState!;
    expect(fin.over).toBe(true);
    const resultEl = root.querySelector("#result") as HTMLElement;
    expect(resultEl.hidden).toBe(false);
    expect(root.querySelector("#new-game")?.className).toBe("primary");
    expect(resultEl.textContent).toMatch(/あなたの勝ち|CPU の勝ち|引き分け/);
  });

  it("handles card deselection, unplayable combination, and cancellation across new games", async () => {
    const wasm = await loadRealWasm();
    let resolveCpu: ((st: State) => void) | null = null;
    const newResolvers: Array<(st: State) => void> = [];
    let resolvePlay: ((st: State) => void) | null = null;

    const st0 = await wasm.newGame(1, 0);
    const stCpu = { ...st0, current: 1 as const };

    const engine: Engine = {
      newGame: vi.fn(
        () =>
          new Promise<State>((r) => {
            newResolvers.push(r);
          }),
      ),
      state: async () => st0,
      play: vi.fn(
        () =>
          new Promise<State>((r) => {
            resolvePlay = r;
          }),
      ),
      cpu: vi.fn(
        () =>
          new Promise<State>((r) => {
            resolveCpu = r;
          }),
      ),
    };

    const root = makeRoot();
    const handle = mountApp(root, engine, idlePvp(), { cpuDelayMs: 20, random: () => 0, seed: () => 1n });
    newResolvers.shift()!(st0);
    await handle.ready;

    const cards = root.querySelectorAll("#hand .card");
    (cards[0] as HTMLButtonElement).click();
    (cards[0] as HTMLButtonElement).click();
    expect(root.querySelector("#preview-info")?.textContent).toBe("カードを2枚選択");

    const hand = st0.hands[0];
    const nonZeroIdx = hand.findIndex((c) => c.value !== 0);
    const zeroIdx = hand.findIndex((c) => c.value === 0);
    if (zeroIdx >= 0 && nonZeroIdx >= 0) {
      (cards[zeroIdx] as HTMLButtonElement).click();
      (cards[nonZeroIdx] as HTMLButtonElement).click();
      expect((root.querySelector("#recip-toggle") as HTMLButtonElement).disabled).toBe(true);
      expect((root.querySelector("#sa-toggle") as HTMLButtonElement).disabled).toBe(true);
      (cards[nonZeroIdx] as HTMLButtonElement).click();
      (cards[zeroIdx] as HTMLButtonElement).click();
    }

    const mv = st0.legal.find((m) => m.form === 0)!;
    (root.querySelector(`#hand .card[data-idx="${mv.i}"]`) as HTMLButtonElement).click();
    (root.querySelector(`#hand .card[data-idx="${mv.j}"]`) as HTMLButtonElement).click();

    (root.querySelector("#axis-toggle") as HTMLButtonElement).click();
    expect(root.querySelector("#axis-toggle")?.classList.contains("active")).toBe(true);
    expect(root.querySelector(".eq-var")?.textContent).toBe("y");
    (root.querySelector("#axis-toggle") as HTMLButtonElement).click();
    expect(root.querySelector(".eq-var")?.textContent).toBe("x");

    if (!(root.querySelector("#recip-toggle") as HTMLButtonElement).disabled) {
      (root.querySelector("#recip-toggle") as HTMLButtonElement).click();
      expect(root.querySelector("#recip-toggle")?.classList.contains("active")).toBe(true);
      (root.querySelector("#recip-toggle") as HTMLButtonElement).click();
    }

    const saBtn = root.querySelector("#sa-toggle") as HTMLButtonElement;
    if (!saBtn.disabled) {
      saBtn.click();
      (root.querySelector("#sa-toggle") as HTMLButtonElement).click();
    }
    if (
      !saBtn.disabled &&
      Number((root.querySelector("#sa-toggle") as HTMLButtonElement).getAttribute("data-sign")) !== mv.sa
    ) {
      (root.querySelector("#sa-toggle") as HTMLButtonElement).click();
    }
    const sbBtn = root.querySelector("#sb-toggle") as HTMLButtonElement;
    if (!sbBtn.disabled && Number(sbBtn.getAttribute("data-sign")) !== mv.sb) sbBtn.click();

    (root.querySelector("#play-btn") as HTMLButtonElement).click();
    const locked = Array.from(root.querySelectorAll("#hand .card, #controls button")) as HTMLButtonElement[];
    expect(locked.map((b) => b.disabled)).toEqual(Array(11).fill(true));
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    resolvePlay!(stCpu);
    await new Promise((r) => setTimeout(r, 0));
    expect(window.__tgState).toBe(st0);
    newResolvers.shift()!(stCpu);
    await vi.waitFor(() => expect(resolveCpu).not.toBeNull());
    expect(root.querySelector("#turn-text")?.textContent).toBe("CPU が考えています…");
    expect((root.querySelector("#hand .card") as HTMLButtonElement).disabled).toBe(true);
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    resolveCpu!(st0);
    await new Promise((r) => setTimeout(r, 0));
    expect(window.__tgState).toBe(stCpu);
    newResolvers.shift()!(stCpu);
    await new Promise((r) => setTimeout(r, 5));
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 30));
    newResolvers.shift()!(st0);
    await vi.waitFor(() => expect(window.__tgState?.turn).toBe(0));

    (root.querySelector("#new-game") as HTMLButtonElement).click();
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    newResolvers.shift()!(stCpu);
    await new Promise((r) => setTimeout(r, 0));
    expect(window.__tgState).toBe(st0);
    newResolvers.shift()!(st0);
    await new Promise((r) => setTimeout(r, 0));
  });

  it("reports errors in newGame, play, cpu, and boot", async () => {
    const wasm = await loadRealWasm();
    const st0 = await wasm.newGame(2, 0);

    const errPlayEngine: Engine = {
      newGame: async () => st0,
      state: async () => st0,
      play: async () => {
        throw "play string error";
      },
      cpu: async () => {
        throw new Error("cpu failed");
      },
    };
    const r1 = makeRoot();
    await mountApp(r1, errPlayEngine, idlePvp(), { cpuDelayMs: 0 }).ready;
    const mv = st0.legal[0];
    (r1.querySelector(`#hand .card[data-idx="${mv.i}"]`) as HTMLButtonElement).click();
    (r1.querySelector(`#hand .card[data-idx="${mv.j}"]`) as HTMLButtonElement).click();
    selectForm(r1, mv.form);
    const sa = r1.querySelector("#sa-toggle") as HTMLButtonElement;
    if (!sa.disabled && Number(sa.getAttribute("data-sign")) !== mv.sa) sa.click();
    const sb = r1.querySelector("#sb-toggle") as HTMLButtonElement;
    if (!sb.disabled && Number(sb.getAttribute("data-sign")) !== mv.sb) sb.click();
    (r1.querySelector("#play-btn") as HTMLButtonElement).click();
    await vi.waitFor(() => {
      const res = r1.querySelector("#result") as HTMLElement;
      expect(res.textContent).toBe("エラー: play string error");
      expect(res.hidden).toBe(false);
      expect(res.className).toBe("result error");
      expect((r1.querySelector("#hand .card") as HTMLButtonElement).disabled).toBe(false);
    });

    const errCpuEngine: Engine = {
      newGame: async () => ({ ...st0, current: 1 }),
      state: async () => st0,
      play: async () => st0,
      cpu: async () => {
        throw new Error("cpu failed");
      },
    };
    const r2 = makeRoot();
    await mountApp(r2, errCpuEngine, idlePvp(), { cpuDelayMs: 0 }).ready;
    expect(r2.querySelector("#result")?.textContent).toBe("エラー: cpu failed");
    expect((r2.querySelector("#result") as HTMLElement).className).toBe("result error");
    expect(r2.querySelector("#turn-text")?.textContent).toBe("CPU の手番");

    const errNewEngine: Engine = {
      newGame: async () => {
        throw new Error("new failed");
      },
      state: async () => st0,
      play: async () => st0,
      cpu: async () => st0,
    };
    const r3 = makeRoot();
    await mountApp(r3, errNewEngine, idlePvp(), { cpuDelayMs: 0 }).ready;
    expect(r3.querySelector("#result")?.textContent).toBe("エラー: new failed");

    const r4 = makeRoot();
    await boot(r4, async () => {
      throw new Error("boot err");
    });
    expect(r4.querySelector("#result")?.textContent).toBe("エラー: boot err");
    expect((r4.querySelector("#result") as HTMLElement).className).toBe("result error");

    const r5 = makeRoot();
    await boot(r5, async () => {
      throw "boot str";
    });
    expect(r5.querySelector("#result")?.textContent).toBe("エラー: boot str");
  });

  it("boots main entry point with real WASM via Worker", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(wasmBytes, { status: 200 })),
    );
    class FakeWorker {
      private readonly hostListeners: Array<(ev: MessageEvent<WorkerRequest>) => void> = [];
      private readonly clientListeners: Array<(ev: MessageEvent<WorkerResponse>) => void> = [];
      constructor() {
        const host: WorkerPort = {
          addEventListener: (_t, l) => this.hostListeners.push(l),
          postMessage: (m) =>
            queueMicrotask(() => this.clientListeners.forEach((l) => l({ data: m } as MessageEvent<WorkerResponse>))),
        };
        attachWorker(host, () => WasmEngine.load());
      }
      addEventListener(type: string, l: EventListener) {
        if (type === "message") this.clientListeners.push(l as (ev: MessageEvent<WorkerResponse>) => void);
      }
      postMessage(msg: WorkerRequest) {
        queueMicrotask(() => this.hostListeners.forEach((l) => l({ data: msg } as MessageEvent<WorkerRequest>)));
      }
    }
    vi.stubGlobal("Worker", FakeWorker);
    makeRoot();
    document.head.innerHTML = '<meta name="tg-server" content="http://server.test">';
    vi.resetModules();
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(window.__tgState).toBeDefined();
    });
  });

  it("renders board SVG, status, hands, equation builder, and history details accurately", async () => {
    const wasm = await loadRealWasm();
    const base = await wasm.newGame(42, 0);
    const richState: State = {
      ...base,
      turn: 3,
      current: 0,
      deckCount: 34,
      scores: [8, 2.5],
      segments: [
        { owner: 0, x1: -10, y1: 0, x2: 10, y2: 0, label: "y = 0", turn: 0 },
        { owner: 1, x1: 0, y1: -10, x2: 0, y2: 10, label: "x = 0", turn: 1 },
      ],
      claims: [
        {
          owner: 0,
          area: 8,
          areaExact: "8",
          turn: 2,
          rings: [
            [
              [0, 0],
              [4, 0],
              [0, 4],
            ],
          ],
        },
      ],
      history: [
        { type: "play", player: 0, label: "y = 0", cards: ["♠Q", "♥K"], gained: 0 },
        { type: "pass", player: 1 },
      ],
    };
    const cpuSpy = vi.fn(async () => ({ ...richState, current: 0 as const, turn: 4 }));
    const newSpy = vi.fn(async () => richState);
    const engine: Engine = {
      newGame: newSpy,
      state: async () => richState,
      play: async () => ({ ...richState, current: 1 as const }),
      cpu: cpuSpy,
    };

    const root = makeRoot();
    await mountApp(root, engine, idlePvp(), { cpuDelayMs: 0 }).ready;
    expect(typeof newSpy.mock.calls[0][0]).toBe("bigint");

    expect(root.querySelector("h1")?.textContent).toBe("1次関数陣取りゲーム");
    expect(Array.from(root.querySelectorAll("h2")).map((e) => e.textContent)).toEqual(["手札", "履歴"]);
    expect(root.querySelector("#opp-hand")).toBeNull();
    expect((root.querySelector("#status") as HTMLElement).className).toBe("status");
    expect((root.querySelector("#board") as HTMLElement).className).toBe("board");
    expect((root.querySelector("#hand") as HTMLElement).className).toBe("cards");
    expect(root.querySelector(".settings")).not.toBeNull();
    expect(root.querySelector(".layout")).not.toBeNull();
    expect((root.querySelector("#controls") as HTMLElement).className).toBe("controls");
    expect((root.querySelector("#history") as HTMLElement).className).toBe("history");
    expect((root.querySelector("#result") as HTMLElement).className).toBe("result");
    expect((root.querySelector("#result") as HTMLElement).hidden).toBe(true);
    const levelOpts = Array.from(root.querySelectorAll("#level option")) as HTMLOptionElement[];
    expect(levelOpts.map((o) => [o.value, o.textContent, o.hasAttribute("selected")])).toEqual([
      ["0", "弱い", false],
      ["1", "普通", true],
      ["2", "強い", false],
    ]);
    const firstOpts = Array.from(root.querySelectorAll("#first option")) as HTMLOptionElement[];
    expect(firstOpts.map((o) => [o.value, o.textContent, o.hasAttribute("selected")])).toEqual([
      ["me", "あなた", false],
      ["cpu", "CPU", false],
      ["random", "ランダム", true],
    ]);
    const guideChk = root.querySelector("#guide") as HTMLInputElement;
    expect(guideChk.type).toBe("checkbox");
    expect(guideChk.checked).toBe(false);
    const newBtn = root.querySelector("#new-game") as HTMLButtonElement;
    expect(newBtn.type).toBe("button");
    expect(newBtn.className).toBe("");
    expect(newBtn.textContent).toBe("新しいゲーム");
    expect(root.querySelector(".eq-builder")?.textContent).toContain("=");
    expect(root.querySelector("#axis-toggle")?.textContent).toBe("y入替");
    expect(root.querySelector("#recip-toggle")?.textContent).toBe("a逆数");
    expect(root.querySelector(".eq-slot")?.textContent).toBe("b");

    const svg = root.querySelector("#board-svg")!;
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.getAttribute("viewBox")).toBe("-11.3 -11 22.3 22.3");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("盤面");
    expect(svg.querySelector("rect.frame")?.getAttribute("width")).toBe("20");
    const gridLines = svg.querySelectorAll(".grid line");
    expect(gridLines).toHaveLength(42);
    expect(gridLines[0].getAttribute("y1")).toBe("-10");
    expect(gridLines[0].getAttribute("y2")).toBe("10");
    expect(gridLines[1].getAttribute("x1")).toBe("-10");
    expect(gridLines[1].getAttribute("x2")).toBe("10");
    expect(svg.querySelectorAll(".grid line.major")).toHaveLength(10);
    expect(svg.querySelectorAll(".grid line.minor")).toHaveLength(32);
    expect(svg.querySelectorAll(":scope > line.axis")).toHaveLength(2);
    expect(svg.querySelectorAll(":scope > text.tick")).toHaveLength(22);
    expect(Array.from(svg.querySelectorAll(":scope > text.axis-label")).map((e) => e.textContent)).toEqual(["x", "y"]);

    const claimPath = svg.querySelector(".claims path")!;
    expect(claimPath.getAttribute("d")).toBe("M0 0 L4 0 L0 -4 Z");
    expect(claimPath.getAttribute("fill-rule")).toBe("evenodd");
    expect(claimPath.getAttribute("fill")).toBe("url(#hatch-0)");
    expect(svg.querySelector("#hatch-0 line")?.getAttribute("stroke")).toBe("#1f56a8");
    expect(svg.querySelector("#hatch-1 line")?.getAttribute("stroke")).toBe("#b4321a");
    expect(svg.querySelector("#hatch-0")?.getAttribute("patternTransform")).toBe("rotate(45)");
    expect(svg.querySelector("#hatch-1")?.getAttribute("patternTransform")).toBe("rotate(-45)");
    expect(claimPath.getAttribute("stroke")).toBe("none");

    const segLines = svg.querySelectorAll(".segments line");
    expect(segLines).toHaveLength(2);
    expect(segLines[0].getAttribute("stroke-width")).toBe("0.1");
    expect(segLines[0].getAttribute("stroke")).toBe("#1f56a8");
    expect(segLines[0].querySelector("title")?.textContent).toBe("あなた: y = 0");
    expect(segLines[1].getAttribute("stroke-width")).toBe("0.18");
    expect(segLines[1].getAttribute("stroke")).toBe("#b4321a");
    expect(segLines[1].getAttribute("y1")).toBe("10");
    expect(segLines[1].getAttribute("y2")).toBe("-10");
    expect(segLines[1].querySelector("title")?.textContent).toBe("CPU: x = 0");

    expect(root.querySelector("#score0")?.textContent).toBe("8");
    expect(root.querySelector("#score1")?.textContent).toBe("2.5");
    expect(root.querySelector("#turn")?.textContent).toBe("ターン 4 / 16");
    expect(root.querySelector("#status .meta")?.textContent).toContain("山札 34 枚");
    expect(root.querySelector("#turn-text")?.textContent).toBe("あなたの手番");
    expect(root.querySelector("#turn-text")?.className).toBe("");

    const histItems = root.querySelectorAll("#history li");
    expect(histItems).toHaveLength(2);
    expect(histItems[0].className).toBe("p1");
    expect(histItems[0].textContent).toBe("CPUパス");
    expect(histItems[1].className).toBe("p0");
    expect(histItems[1].textContent).toBe("あなたy = 0♠Q ♥K");
    expect(Array.from(root.querySelectorAll(".territory span")).map((e) => e.getAttribute("style"))).toEqual([
      "width: 2.00%",
      "width: 0.63%",
    ]);

    const mv = richState.legal[0];
    const c0 = root.querySelector(`#hand .card[data-idx="${mv.i}"]`) as HTMLButtonElement;
    const c1 = root.querySelector(`#hand .card[data-idx="${mv.j}"]`) as HTMLButtonElement;
    c0.click();
    c1.click();
    expect(root.querySelector(".eq-slot.filled")?.textContent).toBe(String(richState.hands[0][mv.j].value));
    selectForm(root, mv.form);

    const saBtn = root.querySelector("#sa-toggle") as HTMLButtonElement;
    if (!saBtn.disabled && Number(saBtn.getAttribute("data-sign")) !== mv.sa) saBtn.click();
    const sbBtn = root.querySelector("#sb-toggle") as HTMLButtonElement;
    if (!sbBtn.disabled && Number(sbBtn.getAttribute("data-sign")) !== mv.sb) sbBtn.click();

    expect(root.querySelector("#board-svg line.preview")).toBeNull();
    expect(root.querySelector("#preview-info")?.textContent).toBe("");

    guideChk.checked = true;
    guideChk.dispatchEvent(new Event("change"));
    const levelSel = root.querySelector("#level") as HTMLSelectElement;
    levelSel.value = "2";
    levelSel.dispatchEvent(new Event("change"));
    expect(root.querySelector("#board-svg line.preview")).toBeNull();

    (root.querySelector("#play-btn") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(cpuSpy).toHaveBeenCalledWith(1));

    (root.querySelector("#new-game") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(root.querySelector("#hand .card.selected")).toBeNull());
    (root.querySelector(`#hand .card[data-idx="${mv.i}"]`) as HTMLButtonElement).click();
    (root.querySelector(`#hand .card[data-idx="${mv.j}"]`) as HTMLButtonElement).click();
    selectForm(root, mv.form);
    const sa2 = root.querySelector("#sa-toggle") as HTMLButtonElement;
    if (!sa2.disabled && Number(sa2.getAttribute("data-sign")) !== mv.sa) sa2.click();
    const sb2 = root.querySelector("#sb-toggle") as HTMLButtonElement;
    if (!sb2.disabled && Number(sb2.getAttribute("data-sign")) !== mv.sb) sb2.click();

    const preview = root.querySelector("#board-svg line.preview")!;
    expect(preview).not.toBeNull();
    expect(preview.getAttribute("stroke")).toBe("#1f56a8");
    expect(preview.getAttribute("x1")).toBe(String(mv.x1));
    expect(preview.getAttribute("y1")).toBe(String(-mv.y1));

    (root.querySelector("#play-btn") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(cpuSpy).toHaveBeenCalledWith(2));
  });
});
