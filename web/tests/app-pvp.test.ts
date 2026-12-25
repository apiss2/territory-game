import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountApp } from "../src/app.js";
import type { Engine } from "../src/engine.js";
import type { PvpStatus } from "../src/pvp-client.js";
import type { MatchStateMessage } from "../src/protocol.js";
import { boardStateOf } from "../src/pvp-view.js";
import type { State } from "../src/state.js";
import { choose, idlePvp, makeRoot, matchState } from "./fixtures.js";

const cpuState = { ...boardStateOf(matchState({ seat: 0 })), current: 0 } as State;

let root: HTMLElement;
let pvp: ReturnType<typeof idlePvp>;
let engine: Engine;

const $ = <T extends HTMLElement = HTMLElement>(q: string) => root.querySelector<T>(q)!;
const button = (q: string) => $<HTMLButtonElement>(q);
const show = (status: PvpStatus) => pvp.emit({ type: "status", status });
const play = (match: MatchStateMessage, online = true) =>
  show({ phase: "playing", match, online, deadline: Date.now() + match.remainingMs });

const search = (division = "plain") => choose(root, "mode-pvp", `division-${division}`, "start");
const visible = () => [!$("#title").hidden, !$("header").hidden, !$(".layout").hidden];
const TITLE = [true, false, false];
const GAME = [false, true, true];
const finished = (overrides: Partial<MatchStateMessage> = {}) =>
  show({
    phase: "finished",
    match: matchState({
      result: {
        winner: 1,
        reason: "resign",
        ratings: [
          { rating: 1580, rd: 80 },
          { rating: 1530, rd: 88 },
        ],
      },
      ...overrides,
    }),
  });

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  root = makeRoot();
  pvp = idlePvp();
  engine = {
    newGame: vi.fn(async () => cpuState),
    play: vi.fn(async () => cpuState),
    cpu: async () => cpuState,
  };
  mountApp(root, engine, pvp, { cpuDelayMs: 0 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("online play in the app", () => {
  it("searches with the chosen division and cancels back to the title", async () => {
    search();
    expect(pvp.search.mock.calls).toEqual([["plain"]]);
    expect(engine.newGame).not.toHaveBeenCalled();
    expect(visible()).toEqual(GAME);
    expect($("#pvp-ratings").textContent).toBe("数強モード");
    show({ phase: "searching", division: "plain", standing: { rating: 1500, rd: 350, games: 0, wins: 0 } });
    expect($("#pvp").hidden).toBe(false);
    expect($("#pvp-message").textContent).toBe("対戦相手を探しています…");
    expect($("#pvp-ratings").textContent).toBe("数強モードのレート 1500");
    expect($("#clock").textContent).toBe("");
    expect([$("#status").hidden, $("#controls").hidden]).toEqual([true, true]);
    expect([$("#hand-panel").hidden, $("#history-panel").hidden]).toEqual([true, true]);
    expect([button("#pvp-cancel").hidden, button("#pvp-resign").hidden]).toEqual([false, true]);
    expect(root.querySelectorAll("#hand .card")).toHaveLength(0);

    button("#pvp-cancel").click();
    expect(pvp.leave).toHaveBeenCalledTimes(1);
    expect(visible()).toEqual(TITLE);
    expect($<HTMLInputElement>("#mode-pvp").checked).toBe(true);

    choose(root, "mode-cpu", "start");
    await vi.runAllTimersAsync();
    expect($("#pvp").hidden).toBe(true);
    expect([$("#status").hidden, $("#controls").hidden]).toEqual([false, false]);
    expect([$("#hand-panel").hidden, $("#history-panel").hidden]).toEqual([false, false]);
    expect(root.querySelectorAll("#hand .card")).toHaveLength(2);
    expect(window.__tgSeat).toBe(0);
  });

  it("leaves the queue without confirmation", () => {
    const confirm = vi.spyOn(window, "confirm");
    search();
    button("#back-title").click();
    expect(confirm).not.toHaveBeenCalled();
    expect(pvp.resign).not.toHaveBeenCalled();
    expect(pvp.leave).toHaveBeenCalledTimes(1);
    expect(visible()).toEqual(TITLE);
  });

  it("resigns a running match before returning to the title only when confirmed", () => {
    search();
    play(matchState());
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    button("#back-title").click();
    expect(confirm.mock.calls).toEqual([["対局を終了してタイトルに戻りますか？"]]);
    expect([pvp.resign.mock.calls.length, pvp.leave.mock.calls.length]).toEqual([0, 0]);
    expect(visible()).toEqual(GAME);
    confirm.mockReturnValue(true);
    button("#back-title").click();
    expect([pvp.resign.mock.calls.length, pvp.leave.mock.calls.length]).toEqual([1, 1]);
    expect(pvp.resign.mock.invocationCallOrder[0]).toBeLessThan(pvp.leave.mock.invocationCallOrder[0]);
    expect(visible()).toEqual(TITLE);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns to the title from a failed connection", () => {
    search();
    show({ phase: "failed", message: "サーバに接続できません" });
    expect($("#pvp-message").textContent).toBe("サーバに接続できません");
    expect(button("#pvp-cancel").hidden).toBe(true);
    button("#back-title").click();
    expect(visible()).toEqual(TITLE);
  });

  it("shows the match from the second seat", () => {
    search();
    play(matchState());
    expect(window.__tgSeat).toBe(1);
    expect($("#score0").textContent).toBe("0");
    expect($("#score1").textContent).toBe("4");
    expect($(".score.cpu span").textContent).toBe("相手");
    expect($("#turn-text").textContent).toBe("あなたの手番");
    expect($("#turn-text").className).toBe("");
    expect(root.querySelector(".segments line")!.getAttribute("stroke")).toBe("#b4321a");
    expect(root.querySelector(".segments title")!.textContent).toBe("相手: y = 0");
    expect($("#pvp-ratings").textContent).toBe("数強モード　あなた 1500　相手 1600");
    expect($("#pvp-message").className).toBe("");
    expect($("#status").hidden).toBe(false);
    expect([button("#pvp-cancel").hidden, button("#pvp-resign").hidden]).toEqual([true, false]);
    play(matchState({ view: { history: [{ type: "pass", player: 1 }], current: 0, legal: [] } }));
    expect($("#history li").className).toBe("p0");
    expect($("#turn-text").textContent).toBe("相手の手番");
    expect($("#turn-text").className).toBe("cpu-turn");
    expect(button("#hand .card").disabled).toBe(true);
  });

  it("sends a move once and waits for the server", () => {
    search("assisted");
    expect(pvp.search.mock.calls).toEqual([["assisted"]]);
    play(matchState({ division: "assisted" }));
    const cards = () => root.querySelectorAll<HTMLButtonElement>("#hand .card");
    cards()[0].click();
    play(matchState({ division: "assisted", connected: [false, true] }));
    expect(root.querySelectorAll("#hand .card.selected")).toHaveLength(1);
    expect($("#pvp-message").className).toBe("alert");
    cards()[1].click();
    expect(root.querySelector("line.preview")!.getAttribute("stroke")).toBe("#1f56a8");
    button("#play-btn").click();
    expect(pvp.play.mock.calls).toEqual([[1, 5]]);
    expect(engine.play).not.toHaveBeenCalled();
    expect(button("#play-btn").disabled).toBe(true);
    expect(cards()[0].disabled).toBe(true);
    expect($("#turn-text").textContent).toBe("あなたの手番");

    pvp.emit({ type: "rejected", code: "illegal_move" });
    expect($("#error-banner").textContent).toBe("エラー: その線は引けません");
    expect($("#error-banner").hidden).toBe(false);
    expect(button("#play-btn").disabled).toBe(false);

    play(matchState({ view: { turn: 2, current: 0, legal: [] } }));
    expect($("#error-banner").hidden).toBe(true);
    expect(root.querySelectorAll("#hand .card.selected")).toHaveLength(0);
  });

  it("shows the guide line by the division of the match, not by the search", () => {
    const cards = () => root.querySelectorAll<HTMLButtonElement>("#hand .card");
    const pick = () => [0, 1].forEach((k) => cards()[k].click());
    search("assisted");
    expect($("#division-name").textContent).toBe("数弱モード");
    play(matchState());
    expect($("#division-name").textContent).toBe("数強モード");
    pick();
    expect(root.querySelector("line.preview")).toBeNull();
    play(matchState({ division: "assisted" }));
    expect(root.querySelector("line.preview")).not.toBeNull();
  });

  it("disables actions while reconnecting", () => {
    search();
    play(matchState(), false);
    expect($("#pvp-message").textContent).toBe("再接続しています…");
    expect(button("#hand .card").disabled).toBe(true);
    expect(button("#pvp-resign").hidden).toBe(true);
  });

  it("counts down only while playing", () => {
    search();
    play(matchState());
    expect($("#clock").textContent).toBe("残り 60 秒");
    vi.advanceTimersByTime(1_000);
    expect($("#clock").textContent).toBe("残り 59 秒");
    play(matchState({ remainingMs: 30_000 }));
    expect(vi.getTimerCount()).toBe(1);
    expect($("#clock").textContent).toBe("残り 30 秒");
    show({ phase: "failed", message: "サーバに接続できません" });
    expect(vi.getTimerCount()).toBe(0);
    expect($("#clock").textContent).toBe("");
    expect($("#pvp-message").textContent).toBe("サーバに接続できません");
  });

  it("resigns only after confirmation", () => {
    search();
    play(matchState());
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    button("#pvp-resign").click();
    expect(pvp.resign).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    button("#pvp-resign").click();
    expect(pvp.resign).toHaveBeenCalledTimes(1);
  });

  it("shows the result with the reason and the rating change", () => {
    search();
    finished();
    expect($("#result-overlay").hidden).toBe(false);
    expect($("#result-heading").textContent).toBe("Win!");
    expect(Array.from(root.querySelectorAll("#result-scores > div")).map((e) => e.textContent)).toEqual([
      "あなた00.00%",
      "相手41.00%",
    ]);
    expect($("#result-reason").textContent).toBe("相手が投了しました");
    expect($("#result-ratings").textContent).toBe("数強モードのレート 1500 → 1530（+30）");
    expect(button("#hand .card").disabled).toBe(true);
    expect(button("#pvp-resign").hidden).toBe(true);
    button("#view-board").click();
    expect([$("#result-overlay").hidden, $("#show-result").hidden]).toEqual([true, false]);
    button("#show-result").click();
    expect($("#result-overlay").hidden).toBe(false);
  });

  it("searches again in the division of the finished match", () => {
    search("plain");
    finished({ division: "assisted" });
    button("#rematch").click();
    expect(pvp.search.mock.calls).toEqual([["plain"], ["assisted"]]);
    expect([$("#result-overlay").hidden, $("#pvp-cancel").hidden]).toEqual([true, false]);
    finished({ division: "assisted" });
    expect($("#result-overlay").hidden).toBe(false);
  });

  it("returns to the title from the result without resigning", () => {
    const confirm = vi.spyOn(window, "confirm");
    search();
    finished();
    button("#result-title").click();
    expect(visible()).toEqual(TITLE);
    expect($("#result-overlay").hidden).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(pvp.resign).not.toHaveBeenCalled();
  });
});
