import { boardSvg } from "./board-view.js";
import { button, h } from "./dom.js";
import { WorkerEngine, type Engine } from "./engine.js";
import { equationBuilder, handCards } from "./equation-view.js";
import { errorMessage } from "./errors.js";
import { createPvpClient, type PvpClient, type PvpStatus } from "./pvp-client.js";
import { PvpPanel, boardStateOf, matchOf, perspectiveOf, rejectionText } from "./pvp-view.js";
import { SettingsPanel } from "./settings-view.js";
import type { BoardState, Level, LegalMove, Seat, State } from "./state.js";
import { historyItem, statusPanel } from "./status-view.js";
import { CPU, CPU_MATCH, Selection } from "./view-model.js";

declare global {
  interface Window {
    __tgState?: BoardState;
    __tgSeat?: Seat;
  }
}

export interface AppOptions {
  cpuDelayMs?: number;
  random?: () => number;
  seed?: () => bigint;
}

const randomSeed = () => crypto.getRandomValues(new BigUint64Array(1))[0];
const errorText = (e: unknown) => `エラー: ${errorMessage(e)}`;

export function mountApp(root: HTMLElement, engine: Engine, pvp: PvpClient, options: AppOptions = {}): Promise<void> {
  const { cpuDelayMs = 400, random = Math.random, seed = randomSeed } = options;
  const game = {
    board: null as BoardState | null,
    view: CPU_MATCH,
    pvp: null as PvpStatus | null,
    level: 1 as Level,
    guide: false,
    busy: false,
    token: 0,
    selection: new Selection(),
  };

  const settings = new SettingsPanel(() => void (settings.online ? startPvp() : startCpuGame()));
  const pvpPanel = new PvpPanel(
    () => pvp.leave(),
    () => window.confirm("投了しますか？") && pvp.resign(),
  );
  const status = h("div", { id: "status", class: "status" });
  const board = h("div", { id: "board", class: "board" });
  const hand = h("div", { id: "hand", class: "cards" });
  const controls = h("div", { id: "controls", class: "controls" });
  const result = h("div", { id: "result", class: "result", hidden: true });
  const history = h("ol", { id: "history", class: "history" });
  const handPanel = h("section", { id: "hand-panel", class: "panel" }, h("h2", {}, "手札"), hand);
  const historyPanel = h(
    "section",
    { id: "history-panel", class: "panel history-panel" },
    h("h2", {}, "履歴"),
    history,
  );
  const right = [pvpPanel.element, status, result, handPanel, controls, historyPanel];
  root.replaceChildren(
    h("header", {}, h("h1", {}, "1次関数陣取りゲーム"), settings.toggle, settings.element),
    h("main", { class: "layout" }, h("div", { class: "left" }, board), h("div", { class: "right" }, ...right)),
  );

  function showResult(text: string, cls: string) {
    result.hidden = false;
    result.className = cls;
    result.textContent = text;
  }

  function reportError(e: unknown) {
    showResult(errorText(e), "result error");
  }

  function renderPvp(): boolean {
    const unmatched = game.pvp !== null && matchOf(game.pvp) === null;
    for (const el of [status, controls, handPanel, historyPanel]) el.hidden = unmatched;
    settings.setLocked(game.pvp?.phase === "searching" || game.pvp?.phase === "playing");
    pvpPanel.show(game.pvp);
    return unmatched;
  }

  function renderControls(st: BoardState, move: LegalMove | null, enabled: boolean) {
    const { selection, view } = game;
    const props = { hand: st.hands[view.seat], selection, enabled, onChange: render };
    const { text, cls } = selection.preview(move);
    const play = button(
      { id: "play-btn", class: "primary", disabled: !enabled || !move, click: () => onPlay(move!) },
      "線を引く",
    );
    const info = h("span", { id: "preview-info", class: cls }, enabled ? text : "");
    hand.replaceChildren(...handCards(props));
    controls.replaceChildren(equationBuilder(props), h("div", { class: "eq-actions" }, play, info));
  }

  function render() {
    const { view, busy } = game;
    const st = game.board!;
    window.__tgState = st;
    window.__tgSeat = view.seat;
    const online = game.pvp === null || (game.pvp.phase === "playing" && game.pvp.online);
    const myTurn = online && !st.over && st.current === view.seat;
    const move = myTurn ? game.selection.findMove(st, view.seat) : null;
    board.replaceChildren(boardSvg(st, game.guide ? move : null, view));
    const unmatched = renderPvp();
    settings.emphasizeStart(st.over || unmatched);
    status.replaceChildren(...statusPanel(st, view, busy && game.pvp === null));
    renderControls(st, move, myTurn && !busy);
    history.replaceChildren(...st.history.map((e) => historyItem(e, view)).reverse());
    result.hidden = true;
    if (st.over) {
      const { text, cls } = view.result(st);
      showResult(text, cls);
    }
  }

  async function settle(token: number, reply: Promise<State>): Promise<boolean> {
    try {
      const next = await reply;
      if (token !== game.token) return false;
      Object.assign(game, { board: next, view: CPU_MATCH, busy: false, selection: new Selection() });
      render();
      return true;
    } catch (e) {
      game.busy = false;
      if (game.board) render();
      reportError(e);
      return false;
    }
  }

  async function advance(token: number, reply: Promise<State>) {
    let settled = await settle(token, reply);
    while (settled && !game.board!.over && game.board!.current === CPU) {
      game.busy = true;
      render();
      await new Promise((r) => setTimeout(r, cpuDelayMs));
      settled = token === game.token && (await settle(token, engine.cpu(game.level)));
    }
  }

  function startCpuGame(): Promise<void> {
    settings.setOpen(false);
    const { level, division } = settings;
    Object.assign(game, { token: game.token + 1, busy: true, pvp: null, level, guide: division === "assisted" });
    renderPvp();
    return advance(game.token, engine.newGame(seed(), settings.first(random())));
  }

  function startPvp(): Promise<void> {
    settings.setOpen(false);
    Object.assign(game, { token: game.token + 1, selection: new Selection() });
    return pvp.search(settings.division);
  }

  function onPlay({ id }: LegalMove) {
    game.busy = true;
    render();
    if (game.pvp === null) void advance(game.token, engine.play(id));
    else pvp.play(game.board!.turn, id);
  }

  function applyPvpStatus(next: PvpStatus) {
    const match = matchOf(next);
    const st = boardStateOf(match);
    if (st.turn !== game.board?.turn) game.selection = new Selection();
    const guide = match?.division === "assisted";
    Object.assign(game, { board: st, view: perspectiveOf(match), pvp: next, guide, busy: false });
    render();
  }

  pvp.subscribe((event) => {
    if (event.type === "status") return applyPvpStatus(event.status);
    game.busy = false;
    render();
    reportError(rejectionText(event.code));
  });
  return startCpuGame();
}

export async function boot(root: HTMLElement, openEngine: () => Engine = () => new WorkerEngine()): Promise<void> {
  try {
    await mountApp(root, openEngine(), createPvpClient());
  } catch (e) {
    root.replaceChildren(h("div", { id: "result", class: "result error" }, errorText(e)));
  }
}
