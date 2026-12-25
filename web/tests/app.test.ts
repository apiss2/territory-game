import { afterEach, describe, expect, it, vi } from "vitest";
import { boot, mountApp } from "../src/app.js";
import type { Engine } from "../src/engine.js";
import type { State } from "../src/state.js";
import { FakeWorker, choose, idlePvp, loadRealWasm, makeRoot, selectMove } from "./fixtures.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const isHidden = (root: HTMLElement, selector: string) => root.querySelector<HTMLElement>(selector)!.hidden;
const textOf = (root: HTMLElement, selector: string) => root.querySelector(selector)!.textContent;
const screens = (root: HTMLElement) => ({
  title: !isHidden(root, "#title"),
  header: !isHidden(root, "header"),
  board: !isHidden(root, ".layout"),
  result: !isHidden(root, "#result-overlay"),
  showResult: !isHidden(root, "#show-result"),
  error: !isHidden(root, "#error-banner"),
});
const NOTHING = { title: false, header: false, board: false, result: false, showResult: false, error: false };
const TITLE = { ...NOTHING, title: true };
const PLAYING = { ...NOTHING, header: true, board: true };

function deferredEngine() {
  const calls: { name: string; args: unknown[]; resolve: (st: State) => void; reject: (e: unknown) => void }[] = [];
  const call =
    (name: string) =>
    (...args: unknown[]) =>
      new Promise<State>((resolve, reject) => calls.push({ name, args, resolve, reject }));
  const engine: Engine = { newGame: call("newGame"), play: call("play"), cpu: call("cpu") };
  return { engine, calls };
}

describe("title screen", () => {
  it("shows only the choices until a game is started", async () => {
    const { engine, calls } = deferredEngine();
    const pvp = idlePvp();
    const root = makeRoot();
    mountApp(root, engine, pvp);
    await flush();
    expect(screens(root)).toEqual(TITLE);
    expect(calls).toEqual([]);
    expect(pvp.search).not.toHaveBeenCalled();
    expect(window.__tgState).toBeUndefined();
    expect(textOf(root, "#title h1")).toBe("1次関数陣取りゲーム");
    const groups = [...root.querySelectorAll("#title fieldset")].map((group) => [
      group.id,
      textOf(group as HTMLElement, "legend"),
      [...group.querySelectorAll("label")].map((label) => label.textContent),
      [...group.querySelectorAll("input")].map((input) => [input.type, input.name, input.id, input.checked]),
    ]);
    expect(groups).toEqual([
      [
        "mode",
        "対戦",
        ["CPU 対戦", "対人戦"],
        [
          ["radio", "mode", "mode-cpu", true],
          ["radio", "mode", "mode-pvp", false],
        ],
      ],
      [
        "division",
        "モード",
        ["数強モード補助線なし", "数弱モード補助線あり"],
        [
          ["radio", "division", "division-plain", true],
          ["radio", "division", "division-assisted", false],
        ],
      ],
      [
        "level",
        "CPU",
        ["弱い", "普通", "強い"],
        [
          ["radio", "level", "level-0", false],
          ["radio", "level", "level-1", true],
          ["radio", "level", "level-2", false],
        ],
      ],
      [
        "first",
        "先攻",
        ["ランダム", "あなた", "CPU"],
        [
          ["radio", "first", "first-random", true],
          ["radio", "first", "first-me", false],
          ["radio", "first", "first-cpu", false],
        ],
      ],
    ]);
  });

  it("offers CPU choices only for CPU games", () => {
    const root = makeRoot();
    mountApp(root, deferredEngine().engine, idlePvp());
    const look = () => [isHidden(root, "#level"), isHidden(root, "#first"), textOf(root, "#start")];
    expect(look()).toEqual([false, false, "対局を始める"]);
    choose(root, "mode-pvp");
    expect(look()).toEqual([true, true, "対戦相手を探す"]);
    choose(root, "mode-cpu");
    expect(look()).toEqual([false, false, "対局を始める"]);
  });

  it.each([
    ["first-me", 0.9, 0],
    ["first-cpu", 0.1, 1],
    ["first-random", 0.49, 0],
    ["first-random", 0.5, 1],
  ])("starts with %s for random %d", (id, rand, first) => {
    const { engine, calls } = deferredEngine();
    const root = makeRoot();
    mountApp(root, engine, idlePvp(), { random: () => rand, seed: () => 7n });
    choose(root, id, "start");
    expect(calls.map(({ name, args }) => [name, args])).toEqual([["newGame", [7n, first]]]);
    expect(screens(root)).toEqual({ ...NOTHING, header: true });
  });
});

describe("app", () => {
  it("plays a full game using real WASM and moves through the result", async () => {
    const wasm = await loadRealWasm();
    const newGame = vi.spyOn(wasm, "newGame");
    const cpu = vi.spyOn(wasm, "cpu");
    const root = makeRoot();
    mountApp(root, wasm, idlePvp(), { cpuDelayMs: 0, seed: () => 42n });
    choose(root, "level-0", "first-cpu", "division-assisted", "start");
    await vi.waitFor(() => expect(window.__tgState?.turn).toBe(1));
    expect(screens(root)).toEqual(PLAYING);
    expect(textOf(root, "#division-name")).toBe("数弱モード");
    expect(root.querySelector("#opp-hand")).toBeNull();
    expect(root.querySelectorAll("#hand .card")).toHaveLength(6);

    while (!window.__tgState!.over) {
      const st = window.__tgState!;
      const move = st.legal[0];
      selectMove(root, move, st.hands[0]);
      choose(root, "play-btn");
      await vi.waitFor(() => {
        const next = window.__tgState!;
        expect(next.over || (next.turn > st.turn && next.current === 0)).toBe(true);
      });
    }

    const { winner } = window.__tgState!;
    expect(screens(root)).toEqual({ ...PLAYING, result: true });
    expect(textOf(root, "#result-heading")).toBe({ 0: "Win!", 1: "Lose", [-1]: "Draw" }[winner!]);
    expect(new Set(cpu.mock.calls.flat())).toEqual(new Set([0]));

    choose(root, "rematch");
    await vi.waitFor(() => expect(window.__tgState?.turn).toBe(1));
    expect(screens(root)).toEqual(PLAYING);
    expect(textOf(root, "#division-name")).toBe("数弱モード");
    expect(newGame.mock.calls).toEqual([
      [42n, 1],
      [42n, 1],
    ]);
  });

  it("opens, closes, and reopens the result over the final board", async () => {
    const base = await (await loadRealWasm()).newGame(1n, 0);
    const over: State = { ...base, over: true, winner: 0, scores: [8, 2.5], legal: [] };
    const { engine, calls } = deferredEngine();
    const root = makeRoot();
    mountApp(root, engine, idlePvp());
    const inert = () => ["header", ".layout"].map((q) => root.querySelector(q)!.hasAttribute("inert"));
    choose(root, "first-me", "start");
    calls[0].resolve({ ...over, over: false });
    await flush();
    expect(inert()).toEqual([false, false]);
    choose(root, "back-title", "start");
    calls[1].resolve(over);
    await flush();

    const overlay = root.querySelector("#result-overlay")!;
    expect([overlay.getAttribute("role"), overlay.getAttribute("aria-modal")]).toEqual(["dialog", "true"]);
    expect(overlay.getAttribute("aria-labelledby")).toBe("result-heading");
    expect(overlay.className).toBe("result-overlay");
    expect(overlay.firstElementChild!.className).toBe("result-card win");
    expect([...root.querySelectorAll("#result-scores > div")].map((e) => e.textContent)).toEqual([
      "あなた82.00%",
      "CPU2.50.63%",
    ]);
    expect([textOf(root, "#result-reason"), textOf(root, "#result-ratings")]).toEqual(["", ""]);
    expect([...overlay.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "再戦",
      "対局を振り返る",
      "タイトルへ戻る",
    ]);
    expect(document.activeElement?.id).toBe("rematch");
    expect(inert()).toEqual([true, true]);

    choose(root, "view-board");
    expect(screens(root)).toEqual({ ...PLAYING, showResult: true });
    expect(document.activeElement?.id).toBe("show-result");
    expect(inert()).toEqual([false, false]);
    choose(root, "show-result");
    expect(screens(root)).toEqual({ ...PLAYING, result: true });
    expect(document.activeElement?.id).toBe("rematch");

    choose(root, "view-board", "back-title");
    expect(screens(root)).toEqual(TITLE);
    choose(root, "start");
    calls[2].resolve(over);
    await flush();
    expect(screens(root)).toEqual({ ...PLAYING, result: true });
    choose(root, "result-title");
    expect(screens(root)).toEqual(TITLE);
    expect(window.__tgState).toBeUndefined();
  });

  it("keeps the choices of the title after returning", async () => {
    const { engine, calls } = deferredEngine();
    const root = makeRoot();
    mountApp(root, engine, idlePvp(), { random: () => 0 });
    choose(root, "division-assisted", "level-2", "first-cpu", "start", "back-title");
    const checked = [...root.querySelectorAll<HTMLInputElement>("#title input")].filter((i) => i.checked);
    expect(checked.map((i) => i.id)).toEqual(["mode-cpu", "division-assisted", "level-2", "first-cpu"]);
    choose(root, "start");
    expect(calls.map(({ args }) => args[1])).toEqual([1, 1]);
  });

  it("ignores every reply that arrives after returning to the title", async () => {
    const st0 = await (await loadRealWasm()).newGame(1n, 0);
    const cpuTurn: State = { ...st0, current: 1 };
    const { engine, calls } = deferredEngine();
    const root = makeRoot();
    mountApp(root, engine, idlePvp(), { cpuDelayMs: 5 });
    const last = () => calls[calls.length - 1];

    choose(root, "start", "back-title");
    last().resolve(st0);
    await flush();
    expect(screens(root)).toEqual(TITLE);

    choose(root, "start", "back-title");
    last().reject(new Error("late"));
    await flush();
    expect(screens(root)).toEqual(TITLE);

    choose(root, "start");
    last().resolve(st0);
    await flush();
    selectMove(root, st0.legal[0], st0.hands[0]);
    choose(root, "play-btn");
    const locked = [...root.querySelectorAll<HTMLButtonElement>("#hand .card, #controls button")];
    expect(locked.map((b) => b.disabled)).toEqual(Array(11).fill(true));
    choose(root, "back-title");
    last().resolve(cpuTurn);
    await flush();
    expect(screens(root)).toEqual(TITLE);

    choose(root, "start");
    last().resolve(cpuTurn);
    await flush();
    expect(textOf(root, "#turn-text")).toBe("CPU が考えています…");
    choose(root, "back-title");
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.filter(({ name }) => name === "cpu")).toHaveLength(0);

    choose(root, "start");
    last().resolve(cpuTurn);
    await vi.waitFor(() => expect(last().name).toBe("cpu"));
    const thinking = last();
    choose(root, "back-title", "start");
    last().resolve(st0);
    await flush();
    thinking.resolve({ ...st0, turn: 9 });
    await flush();
    expect(window.__tgState).toBe(st0);
    expect(screens(root)).toEqual(PLAYING);
  });

  it("toggles cards, axis, reciprocal, and signs", async () => {
    const st = await (await loadRealWasm()).newGame(1n, 0);
    const hand = st.hands[0].map((card, k) => ({ ...card, value: k }));
    const root = makeRoot();
    mountApp(root, { ...deferredEngine().engine, newGame: async () => ({ ...st, hands: [hand, []] }) }, idlePvp());
    choose(root, "first-me", "start");
    await flush();
    const card = (k: number) => root.querySelectorAll<HTMLButtonElement>("#hand .card")[k].click();
    const button = (id: string) => root.querySelector<HTMLButtonElement>(`#${id}`)!;
    card(0);
    card(0);
    expect(textOf(root, "#preview-info")).toBe("カードを2枚選択");
    card(0);
    card(1);
    expect([button("recip-toggle").disabled, button("sa-toggle").disabled]).toEqual([true, true]);
    card(0);
    card(2);
    choose(root, "axis-toggle");
    expect(button("axis-toggle").classList.contains("active")).toBe(true);
    expect(textOf(root, ".eq-var")).toBe("y");
    choose(root, "axis-toggle");
    expect(textOf(root, ".eq-var")).toBe("x");
    choose(root, "recip-toggle");
    expect(button("recip-toggle").classList.contains("active")).toBe(true);
    choose(root, "sa-toggle");
    expect(button("sa-toggle").getAttribute("data-sign")).toBe("-1");
    choose(root, "sb-toggle");
    expect(button("sb-toggle").getAttribute("data-sign")).toBe("-1");
  });

  it("reports a failed move and clears the report on the next one", async () => {
    const st0 = await (await loadRealWasm()).newGame(2n, 0);
    const { engine, calls } = deferredEngine();
    const root = makeRoot();
    mountApp(root, engine, idlePvp());
    choose(root, "start");
    calls[0].resolve(st0);
    await flush();
    selectMove(root, st0.legal[0], st0.hands[0]);
    choose(root, "play-btn");
    calls[1].reject("play string error");
    await flush();
    expect(textOf(root, "#error-banner")).toBe("エラー: play string error");
    expect(root.querySelector("#error-banner")!.getAttribute("role")).toBe("alert");
    expect(screens(root)).toEqual({ ...PLAYING, error: true });
    expect(root.querySelector<HTMLButtonElement>("#hand .card")!.disabled).toBe(false);
    choose(root, "play-btn");
    expect(screens(root)).toEqual(PLAYING);
  });

  it("reports failures of the CPU and of a new game, and returns to the title", async () => {
    const st0 = await (await loadRealWasm()).newGame(2n, 0);
    const { engine, calls } = deferredEngine();
    const root = makeRoot();
    mountApp(root, engine, idlePvp(), { cpuDelayMs: 0 });
    choose(root, "start");
    calls[0].resolve({ ...st0, current: 1 });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1].reject(new Error("cpu failed"));
    await flush();
    expect(textOf(root, "#error-banner")).toBe("エラー: cpu failed");
    expect(textOf(root, "#turn-text")).toBe("CPU の手番");

    choose(root, "back-title");
    expect(screens(root)).toEqual(TITLE);
    choose(root, "start");
    calls[2].reject(new Error("new failed"));
    await flush();
    expect(textOf(root, "#error-banner")).toBe("エラー: new failed");
    expect(screens(root)).toEqual({ ...NOTHING, header: true, error: true });
    choose(root, "back-title");
    expect(screens(root)).toEqual(TITLE);
  });

  it.each([
    [new Error("boot err"), "エラー: boot err"],
    ["boot str", "エラー: boot str"],
  ])("reports a boot failure %#", (failure, text) => {
    const root = makeRoot();
    boot(root, () => {
      throw failure;
    });
    expect(textOf(root, "#error-banner")).toBe(text);
    expect(root.querySelector("#error-banner")!.className).toBe("error-banner");
    expect(isHidden(root, "#error-banner")).toBe(false);
  });

  it("boots main entry point with real WASM via Worker", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const root = makeRoot();
    document.head.innerHTML = '<meta name="tg-server" content="http://server.test">';
    vi.resetModules();
    await import("../src/main.js");
    expect(screens(root)).toEqual(TITLE);
    choose(root, "start");
    await vi.waitFor(() => expect(window.__tgState).toBeDefined());
  });

  it("renders board SVG, status, hands, equation builder, and history details accurately", async () => {
    const wasm = await loadRealWasm();
    const base = await wasm.newGame(42n, 0);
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
      play: async () => ({ ...richState, current: 1 as const }),
      cpu: cpuSpy,
    };

    const root = makeRoot();
    mountApp(root, engine, idlePvp(), { cpuDelayMs: 0 });
    choose(root, "start");
    await vi.waitFor(() => expect(window.__tgState).toBe(richState));
    expect(typeof newSpy.mock.calls[0][0]).toBe("bigint");

    expect(root.querySelector("header h1")?.textContent).toBe("1次関数陣取りゲーム");
    expect(Array.from(root.querySelectorAll(".layout h2")).map((e) => e.textContent)).toEqual(["手札", "履歴"]);
    expect(root.querySelector("#opp-hand")).toBeNull();
    expect((root.querySelector("#status") as HTMLElement).className).toBe("status");
    expect((root.querySelector("#board") as HTMLElement).className).toBe("board");
    expect((root.querySelector("#hand") as HTMLElement).className).toBe("cards");
    expect(root.querySelector(".layout")).not.toBeNull();
    expect((root.querySelector("#controls") as HTMLElement).className).toBe("controls");
    expect((root.querySelector("#history") as HTMLElement).className).toBe("history");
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
    selectMove(root, mv, richState.hands[0]);
    expect(root.querySelector(".eq-slot.filled")?.textContent).toBe(String(richState.hands[0][mv.j].value));

    expect(root.querySelector("#board-svg line.preview")).toBeNull();
    expect(root.querySelector("#preview-info")?.textContent).toBe("");

    (root.querySelector("#play-btn") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(cpuSpy).toHaveBeenCalledWith(1));

    choose(root, "back-title", "division-assisted", "level-2", "start");
    await vi.waitFor(() => expect(window.__tgState).toBe(richState));
    expect(root.querySelector("#hand .card.selected")).toBeNull();
    selectMove(root, mv, richState.hands[0]);

    const preview = root.querySelector("#board-svg line.preview")!;
    expect(preview).not.toBeNull();
    expect(preview.getAttribute("stroke")).toBe("#1f56a8");
    expect(preview.getAttribute("x1")).toBe(String(mv.x1));
    expect(preview.getAttribute("y1")).toBe(String(-mv.y1));

    (root.querySelector("#play-btn") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(cpuSpy).toHaveBeenCalledWith(2));
  });
});
