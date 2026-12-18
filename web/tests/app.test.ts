import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { boot, mountApp } from "../src/app.js";
import { WasmEngine, type Engine, type State } from "../src/engine.js";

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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("app", () => {
  it("plays a full game using real WASM and covers board, controls, and terminal result", async () => {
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

    const handle = mountApp(root, engine, { cpuDelayMs: 0, seed: () => 42n });
    await handle.ready;

    expect(root.querySelector("#board-svg")).not.toBeNull();
    expect(root.querySelectorAll("#hand .card")).toHaveLength(6);
    expect(root.querySelectorAll("#opp-hand .card.back")).toHaveLength(6);

    const levelSel = root.querySelector("#level") as HTMLSelectElement;
    levelSel.value = "0";
    levelSel.dispatchEvent(new Event("change"));

    const firstSel = root.querySelector("#first") as HTMLSelectElement;
    firstSel.value = "cpu";
    (root.querySelector("#new-game") as HTMLButtonElement).click();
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

      const formRadio = root.querySelector(`input[name="form"][value="${m.form}"]`) as HTMLInputElement;
      formRadio.checked = true;
      formRadio.dispatchEvent(new Event("change"));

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
    expect(resultEl.textContent).toMatch(/あなたの勝ち|CPU の勝ち|引き分け/);

    if (fin.claims.length === 0) {
      const base = fin;
      const claimEngine: Engine = {
        newGame: async () => ({
          ...base,
          over: false,
          current: 0,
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
        }),
        state: async () => base,
        play: async () => base,
        cpu: async () => base,
      };
      const r2 = makeRoot();
      await mountApp(r2, claimEngine, { cpuDelayMs: 0 }).ready;
      expect(r2.querySelectorAll("#board-svg .claims path").length).toBe(1);
    }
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
    const handle = mountApp(root, engine, { cpuDelayMs: 20, seed: () => 1n });
    newResolvers.shift()!(st0);
    await handle.ready;

    const cards = root.querySelectorAll("#hand .card");
    (cards[0] as HTMLButtonElement).click();
    (cards[0] as HTMLButtonElement).click();
    expect(root.querySelector("#preview-info")?.textContent).toContain("手札から2枚");

    const hand = st0.hands[0];
    const unplayable = st0.legal.find((m) => m.form === 0);
    const nonZeroIdx = hand.findIndex((c) => c.value !== 0);
    const zeroIdx = hand.findIndex((c) => c.value === 0);
    if (zeroIdx >= 0 && nonZeroIdx >= 0) {
      (cards[zeroIdx] as HTMLButtonElement).click();
      (cards[nonZeroIdx] as HTMLButtonElement).click();
      const form1 = root.querySelector('input[name="form"][value="1"]') as HTMLInputElement;
      form1.checked = true;
      form1.dispatchEvent(new Event("change"));
      expect(root.querySelector("#preview-info")?.textContent).toContain("引けません");
    }

    const mv = unplayable!;
    (root.querySelector(`#hand .card[data-idx="${mv.i}"]`) as HTMLButtonElement).click();
    (root.querySelector(`#hand .card[data-idx="${mv.j}"]`) as HTMLButtonElement).click();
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

    const formRadio = root.querySelector(`input[name="form"][value="${mv.form}"]`) as HTMLInputElement;
    formRadio.checked = true;
    formRadio.dispatchEvent(new Event("change"));

    (root.querySelector("#play-btn") as HTMLButtonElement).click();
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    resolvePlay!(stCpu);
    newResolvers.shift()!(stCpu);
    await vi.waitFor(() => expect(resolveCpu).not.toBeNull());
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    resolveCpu!(st0);
    newResolvers.shift()!(stCpu);
    await new Promise((r) => setTimeout(r, 5));
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 30));
    newResolvers.shift()!(st0);
    await vi.waitFor(() => expect(window.__tgState?.turn).toBe(0));

    (root.querySelector("#new-game") as HTMLButtonElement).click();
    (root.querySelector("#new-game") as HTMLButtonElement).click();
    newResolvers.shift()!(st0);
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
    await mountApp(r1, errPlayEngine, { cpuDelayMs: 0 }).ready;
    const mv = st0.legal[0];
    (r1.querySelector(`#hand .card[data-idx="${mv.i}"]`) as HTMLButtonElement).click();
    (r1.querySelector(`#hand .card[data-idx="${mv.j}"]`) as HTMLButtonElement).click();
    const form = r1.querySelector(`input[name="form"][value="${mv.form}"]`) as HTMLInputElement;
    form.checked = true;
    form.dispatchEvent(new Event("change"));
    const sa = r1.querySelector("#sa-toggle") as HTMLButtonElement;
    if (!sa.disabled && Number(sa.getAttribute("data-sign")) !== mv.sa) sa.click();
    const sb = r1.querySelector("#sb-toggle") as HTMLButtonElement;
    if (!sb.disabled && Number(sb.getAttribute("data-sign")) !== mv.sb) sb.click();
    (r1.querySelector("#play-btn") as HTMLButtonElement).click();
    await vi.waitFor(() => {
      expect(r1.querySelector("#result")?.textContent).toBe("エラー: play string error");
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
    await mountApp(r2, errCpuEngine, { cpuDelayMs: 0 }).ready;
    expect(r2.querySelector("#result")?.textContent).toBe("エラー: cpu failed");

    const errNewEngine: Engine = {
      newGame: async () => {
        throw new Error("new failed");
      },
      state: async () => st0,
      play: async () => st0,
      cpu: async () => st0,
    };
    const r3 = makeRoot();
    await mountApp(r3, errNewEngine, { cpuDelayMs: 0 }).ready;
    expect(r3.querySelector("#result")?.textContent).toBe("エラー: new failed");

    const r4 = makeRoot();
    await boot(r4, async () => {
      throw new Error("boot err");
    });
    expect(r4.querySelector("#result")?.textContent).toBe("エラー: boot err");

    const r5 = makeRoot();
    await boot(r5, async () => {
      throw "boot str";
    });
    expect(r5.querySelector("#result")?.textContent).toBe("エラー: boot str");
  });

  it("boots main entry point with real WASM", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(wasmBytes, { status: 200 })),
    );
    makeRoot();
    vi.resetModules();
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(window.__tgState).toBeDefined();
    });
  });

  it("renders board SVG, status, hands, controls, and history details accurately", async () => {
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
    const engine: Engine = {
      newGame: async () => richState,
      state: async () => richState,
      play: async () => ({ ...richState, current: 1 as const }),
      cpu: cpuSpy,
    };

    const root = makeRoot();
    await mountApp(root, engine, { cpuDelayMs: 0, seed: () => 99n }).ready;

    const svg = root.querySelector("#board-svg")!;
    expect(svg.getAttribute("viewBox")).toBe("-11.6 -11.2 22.8 22.8");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("盤面");
    expect(svg.querySelector("rect.frame")?.getAttribute("width")).toBe("20");
    expect(svg.querySelectorAll(".grid line")).toHaveLength(42);
    expect(svg.querySelectorAll(".grid line.major")).toHaveLength(10);
    expect(svg.querySelectorAll(".grid line.minor")).toHaveLength(32);
    expect(svg.querySelectorAll(":scope > line.axis")).toHaveLength(2);
    expect(svg.querySelectorAll(":scope > text.tick")).toHaveLength(21);
    expect(Array.from(svg.querySelectorAll(":scope > text.axis-label")).map((e) => e.textContent)).toEqual(["x", "y"]);

    const claimPath = svg.querySelector(".claims path")!;
    expect(claimPath.getAttribute("d")).toBe("M0 0 L4 0 L0 -4 Z");
    expect(claimPath.getAttribute("fill-rule")).toBe("evenodd");
    expect(claimPath.getAttribute("fill")).toBe("#2f6fb5");
    expect(claimPath.getAttribute("fill-opacity")).toBe("0.3");
    expect(claimPath.getAttribute("stroke")).toBe("none");

    const segLines = svg.querySelectorAll(".segments line");
    expect(segLines).toHaveLength(2);
    expect(segLines[0].getAttribute("stroke-width")).toBe("0.14");
    expect(segLines[0].getAttribute("stroke")).toBe("#2f6fb5");
    expect(segLines[0].querySelector("title")?.textContent).toBe("あなた: y = 0");
    expect(segLines[1].getAttribute("stroke-width")).toBe("0.28");
    expect(segLines[1].getAttribute("stroke")).toBe("#c4473f");
    expect(segLines[1].getAttribute("y1")).toBe("10");
    expect(segLines[1].getAttribute("y2")).toBe("-10");
    expect(segLines[1].getAttribute("stroke-linecap")).toBe("round");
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
    expect(histItems[0].textContent).toBe("CPU: パス");
    expect(histItems[1].className).toBe("p0");
    expect(histItems[1].textContent).toBe("あなた: y = 0（♠Q, ♥K）");

    const mv = richState.legal[0];
    const c0 = root.querySelector(`#hand .card[data-idx="${mv.i}"]`) as HTMLButtonElement;
    const c1 = root.querySelector(`#hand .card[data-idx="${mv.j}"]`) as HTMLButtonElement;
    c0.click();
    c1.click();
    const selCards = root.querySelectorAll("#hand .card.selected");
    expect(selCards).toHaveLength(2);
    expect(root.querySelector(`#hand .card[data-idx="${mv.i}"] .badge`)?.textContent).toBe("a");
    expect(root.querySelector(`#hand .card[data-idx="${mv.j}"] .badge`)?.textContent).toBe("b");

    const formRadio = root.querySelector(`input[name="form"][value="${mv.form}"]`) as HTMLInputElement;
    formRadio.checked = true;
    formRadio.dispatchEvent(new Event("change"));
    const saBtn = root.querySelector("#sa-toggle") as HTMLButtonElement;
    if (!saBtn.disabled && Number(saBtn.getAttribute("data-sign")) !== mv.sa) saBtn.click();
    const sbBtn = root.querySelector("#sb-toggle") as HTMLButtonElement;
    if (!sbBtn.disabled && Number(sbBtn.getAttribute("data-sign")) !== mv.sb) sbBtn.click();

    const preview = root.querySelector("#board-svg line.preview")!;
    expect(preview).not.toBeNull();
    expect(preview.getAttribute("stroke")).toBe("#2f6fb5");
    expect(preview.getAttribute("x1")).toBe(String(mv.x1));
    expect(preview.getAttribute("y1")).toBe(String(-mv.y1));

    const levelSel = root.querySelector("#level") as HTMLSelectElement;
    levelSel.value = "2";
    levelSel.dispatchEvent(new Event("change"));
    (root.querySelector("#play-btn") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(cpuSpy).toHaveBeenCalledWith(2));
  });
});
