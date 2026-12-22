import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountApp } from "../src/app.js";
import type { Engine } from "../src/engine.js";
import type { PvpStatus } from "../src/pvp-client.js";
import type { MatchStateMessage } from "../src/protocol.js";
import { boardStateOf } from "../src/pvp-view.js";
import type { State } from "../src/state.js";
import { idlePvp, matchState } from "./fixtures.js";

const cpuState = { ...boardStateOf(matchState({ seat: 0 })), current: 0 } as State;

let root: HTMLElement;
let pvp: ReturnType<typeof idlePvp>;
let engine: Engine;

const $ = <T extends HTMLElement = HTMLElement>(q: string) => root.querySelector<T>(q)!;
const button = (q: string) => $<HTMLButtonElement>(q);
const show = (status: PvpStatus) => pvp.emit({ type: "status", status });
const play = (match: MatchStateMessage, online = true) =>
  show({ phase: "playing", match, online, deadline: Date.now() + match.remainingMs });

function choosePvp() {
  const mode = $<HTMLSelectElement>("#mode");
  mode.value = "pvp";
  mode.dispatchEvent(new Event("change"));
}

beforeEach(async () => {
  vi.useFakeTimers({ now: 0 });
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app")!;
  pvp = idlePvp();
  engine = {
    newGame: vi.fn(async () => cpuState),
    state: async () => cpuState,
    play: vi.fn(async () => cpuState),
    cpu: async () => cpuState,
  };
  await mountApp(root, engine, pvp, { cpuDelayMs: 0 }).ready;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("online play in the app", () => {
  it("switches settings by mode", () => {
    const labels = () => ["#level", "#first"].map((q) => $(q).closest("label")!.hidden);
    expect(labels()).toEqual([false, false]);
    expect($("#pvp").hidden).toBe(true);
    expect(Array.from(root.querySelectorAll("#mode option")).map((o) => o.textContent)).toEqual(["CPU 戦", "対人戦"]);
    choosePvp();
    expect(labels()).toEqual([true, true]);
    expect(button("#new-game").textContent).toBe("対戦相手を探す");
    $<HTMLSelectElement>("#mode").value = "cpu";
    $("#mode").dispatchEvent(new Event("change"));
    expect(labels()).toEqual([false, false]);
    expect(button("#new-game").textContent).toBe("新しいゲーム");
  });

  it("searches, cancels, and returns to a CPU game", async () => {
    choosePvp();
    button("#settings-toggle").click();
    button("#new-game").click();
    expect(pvp.search.mock.calls).toEqual([["plain"]]);
    expect($("#settings").classList.contains("open")).toBe(false);
    show({ phase: "searching", division: "plain", standing: { rating: 1500, rd: 350, games: 0, wins: 0 } });
    expect($("#pvp").hidden).toBe(false);
    expect($("#pvp-message").textContent).toBe("対戦相手を探しています…");
    expect($("#pvp-ratings").textContent).toBe("補助輪なしのレート 1500");
    expect($("#clock").textContent).toBe("");
    expect([button("#new-game").disabled, $<HTMLSelectElement>("#mode").disabled]).toEqual([true, true]);
    expect([$("#status").hidden, $("#controls").hidden]).toEqual([true, true]);
    expect([button("#pvp-cancel").hidden, button("#pvp-resign").hidden]).toEqual([false, true]);
    expect(root.querySelectorAll("#hand .card")).toHaveLength(0);
    expect([$("#hand-panel").hidden, $("#history-panel").hidden]).toEqual([true, true]);
    expect(button("#new-game").classList.contains("primary")).toBe(true);

    button("#pvp-cancel").click();
    expect(pvp.leave).toHaveBeenCalledTimes(1);
    show({ phase: "idle" });
    expect([button("#new-game").disabled, $<HTMLSelectElement>("#mode").disabled]).toEqual([false, false]);
    expect(button("#pvp-cancel").hidden).toBe(true);

    $<HTMLSelectElement>("#mode").value = "cpu";
    button("#new-game").click();
    await vi.runAllTimersAsync();
    expect($("#pvp").hidden).toBe(true);
    expect([$("#status").hidden, $("#controls").hidden]).toEqual([false, false]);
    expect([$("#hand-panel").hidden, $("#history-panel").hidden]).toEqual([false, false]);
    expect(button("#new-game").classList.contains("primary")).toBe(false);
    expect(root.querySelectorAll("#hand .card")).toHaveLength(2);
    expect(window.__tgSeat).toBe(0);
  });

  it("shows the match from the second seat", () => {
    play(matchState());
    expect(window.__tgSeat).toBe(1);
    expect($("#score0").textContent).toBe("0");
    expect($("#score1").textContent).toBe("4");
    expect($(".score.cpu span").textContent).toBe("相手");
    expect($("#turn-text").textContent).toBe("あなたの手番");
    expect($("#turn-text").className).toBe("");
    expect(root.querySelector(".segments line")!.getAttribute("stroke")).toBe("#bd3618");
    expect(root.querySelector(".segments title")!.textContent).toBe("相手: y = 0");
    expect($("#pvp-ratings").textContent).toBe("補助輪なし　あなた 1500　相手 1600");
    expect($("#pvp-message").className).toBe("");
    expect($("#status").hidden).toBe(false);
    play(matchState({ view: { history: [{ type: "pass", player: 1 }], current: 0, legal: [] } }));
    expect($("#history li").className).toBe("p0");
    expect($("#turn-text").textContent).toBe("相手の手番");
    expect($("#turn-text").className).toBe("cpu-turn");
    expect(button("#hand .card").disabled).toBe(true);
  });

  it("sends a move once and waits for the server", () => {
    $<HTMLInputElement>("#guide").checked = true;
    choosePvp();
    button("#new-game").click();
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
    expect($("#result").textContent).toBe("エラー: その線は引けません");
    expect(button("#play-btn").disabled).toBe(false);

    play(matchState({ view: { turn: 2, current: 0, legal: [] } }));
    expect($("#result").hidden).toBe(true);
    expect(root.querySelectorAll("#hand .card.selected")).toHaveLength(0);
  });

  it("shows the guide line by the division of the match, not by the checkbox", () => {
    const cards = () => root.querySelectorAll<HTMLButtonElement>("#hand .card");
    const pick = () => [0, 1].forEach((k) => cards()[k].click());
    $<HTMLInputElement>("#guide").checked = true;
    play(matchState());
    pick();
    expect(root.querySelector("line.preview")).toBeNull();
    $<HTMLInputElement>("#guide").checked = false;
    play(matchState({ division: "assisted" }));
    expect(root.querySelector("line.preview")).not.toBeNull();
  });

  it("disables actions while reconnecting", () => {
    play(matchState(), false);
    expect($("#pvp-message").textContent).toBe("再接続しています…");
    expect(button("#hand .card").disabled).toBe(true);
    expect(button("#pvp-resign").hidden).toBe(true);
  });

  it("counts down only while playing", () => {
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
    expect(button("#new-game").disabled).toBe(false);
  });

  it("resigns only after confirmation", () => {
    play(matchState());
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    button("#pvp-resign").click();
    expect(pvp.resign).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    button("#pvp-resign").click();
    expect(pvp.resign).toHaveBeenCalledTimes(1);
  });

  it("shows the result and allows the next search", () => {
    const ratings: [{ rating: number; rd: number }, { rating: number; rd: number }] = [
      { rating: 1580, rd: 80 },
      { rating: 1530, rd: 88 },
    ];
    show({ phase: "finished", match: matchState({ result: { winner: 1, reason: "resign", ratings } }) });
    expect($("#result").textContent).toBe("あなたの勝ち（0 - 4）");
    expect($("#pvp-message").textContent).toBe("相手が投了しました");
    expect($("#pvp-ratings").textContent).toBe("補助輪なしのレート 1500 → 1530（+30）");
    expect(button("#hand .card").disabled).toBe(true);
    expect(button("#pvp-resign").hidden).toBe(true);
    expect(button("#new-game").disabled).toBe(false);
  });

  it("starts searching even when the CPU engine never answers", () => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app")!;
    pvp = idlePvp();
    void mountApp(root, { ...engine, newGame: () => new Promise(() => {}) }, pvp);
    choosePvp();
    button("#new-game").click();
    show({ phase: "searching", division: "plain", standing: null });
    expect($("#pvp").hidden).toBe(false);
  });
});
