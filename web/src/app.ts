import { boardSvg } from "./board-view.js";
import { button, h } from "./dom.js";
import { WorkerEngine, type Engine } from "./engine.js";
import { equationBuilder, handCards } from "./equation-view.js";
import { errorMessage } from "./errors.js";
import { createPvpClient, type PvpClient, type PvpStatus } from "./pvp-client.js";
import {
  PvpPanel,
  boardStateOf,
  matchOf,
  panelText,
  perspectiveOf,
  rejectionText,
  type SessionStatus,
} from "./pvp-view.js";
import { ResultOverlay, type ResultContent } from "./result-view.js";
import { sharePost } from "./share-view.js";
import { deviceSharer, type Sharer } from "./share.js";
import type { BoardState, LegalMove, Seat, State } from "./state.js";
import { historyItem, statusPanel } from "./status-view.js";
import { TitleView, type MatchSetup } from "./title-view.js";
import { CPU, CPU_MATCH, DIVISION_NAMES, Selection, firstSeat } from "./view-model.js";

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
  sharer?: Sharer;
}

const randomSeed = () => crypto.getRandomValues(new BigUint64Array(1))[0];
const errorText = (e: unknown) => `エラー: ${errorMessage(e)}`;

function errorBanner(text: string): HTMLElement {
  return h("div", { id: "error-banner", class: "error-banner", role: "alert", hidden: text === "" }, text);
}

export function mountApp(root: HTMLElement, engine: Engine, pvp: PvpClient, options: AppOptions = {}): void {
  const { cpuDelayMs = 400, random = Math.random, seed = randomSeed, sharer = deviceSharer() } = options;
  const title = new TitleView(() => void start(title.setup));
  const game = {
    screen: "title" as "title" | "game",
    setup: title.setup,
    board: null as BoardState | null,
    view: CPU_MATCH,
    pvp: null as SessionStatus | null,
    busy: false,
    error: "",
    resultDismissed: false,
    token: 0,
    selection: new Selection(),
  };

  const pvpPanel = new PvpPanel(
    () => pvp.leave(),
    () => window.confirm("投了しますか？") && pvp.resign(),
  );
  const overlay = new ResultOverlay(
    {
      onRematch: () => void start(game.setup),
      onViewBoard: () => {
        dismissResult(true);
        showResult.focus();
      },
      onTitle: leaveGame,
      onShare: () => sharer.send(sharePost(game.board!, game.view, game.setup.division, window.location.origin)),
    },
    sharer,
  );
  const division = h("span", { id: "division-name", class: "division-name" });
  const showResult = button({ id: "show-result", click: () => dismissResult(false) }, "結果を見る");
  const backTitle = button({ id: "back-title", click: leaveGame }, "タイトルへ");
  const header = h("header", {}, h("h1", {}, "1次関数陣取りゲーム"), division, showResult, backTitle);
  const banner = errorBanner("");
  const status = h("div", { id: "status", class: "status" });
  const board = h("div", { id: "board", class: "board" });
  const hand = h("div", { id: "hand", class: "cards" });
  const controls = h("div", { id: "controls", class: "controls" });
  const history = h("ol", { id: "history", class: "history" });
  const handPanel = h("section", { id: "hand-panel", class: "panel" }, h("h2", {}, "手札"), hand);
  const historyPanel = h(
    "section",
    { id: "history-panel", class: "panel history-panel" },
    h("h2", {}, "履歴"),
    history,
  );
  const right = [pvpPanel.element, status, handPanel, controls, historyPanel];
  const layout = h(
    "main",
    { class: "layout" },
    h("div", { class: "left" }, board),
    h("div", { class: "right" }, ...right),
  );
  root.replaceChildren(title.element, header, banner, layout, overlay.element);

  function resultContent(st: BoardState): ResultContent {
    const { message = "", ratings = "" } = game.pvp ? panelText(game.pvp) : {};
    return { ...game.view.result(st), reason: message, ratings };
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

  function renderBoard(st: BoardState) {
    const { view, busy, setup } = game;
    const online = game.pvp === null || (game.pvp.phase === "playing" && game.pvp.online);
    const myTurn = online && !st.over && st.current === view.seat;
    const move = myTurn ? game.selection.findMove(st, view.seat) : null;
    const unmatched = game.pvp !== null && matchOf(game.pvp) === null;
    for (const el of [status, controls, handPanel, historyPanel]) el.hidden = unmatched;
    board.replaceChildren(boardSvg(st, setup.division === "assisted" ? move : null, view));
    status.replaceChildren(...statusPanel(st, view, busy && game.pvp === null));
    renderControls(st, move, myTurn && !busy);
    history.replaceChildren(...st.history.map((e) => historyItem(e, view)).reverse());
  }

  function render() {
    const { screen, board: st, error, resultDismissed } = game;
    const finished = st?.over ? st : null;
    const result = resultDismissed ? null : finished;
    window.__tgState = st ?? undefined;
    window.__tgSeat = game.view.seat;
    title.element.hidden = screen === "game";
    header.hidden = screen === "title";
    layout.hidden = st === null;
    for (const el of [header, layout]) el.toggleAttribute("inert", result !== null);
    division.textContent = DIVISION_NAMES[game.setup.division];
    showResult.hidden = !finished || !resultDismissed;
    banner.hidden = error === "";
    banner.textContent = error;
    pvpPanel.show(game.pvp);
    if (st) renderBoard(st);
    overlay.show(result && resultContent(result));
  }

  function dismissResult(resultDismissed: boolean) {
    Object.assign(game, { resultDismissed });
    render();
  }

  async function settle(token: number, reply: Promise<State>): Promise<boolean> {
    const outcome = await reply.then(
      (next) => ({ board: next, error: "", selection: new Selection() }),
      (e: unknown) => ({ error: errorText(e) }),
    );
    if (token !== game.token) return false;
    Object.assign(game, { ...outcome, busy: false });
    render();
    return outcome.error === "";
  }

  async function advance(token: number, reply: Promise<State>) {
    let settled = await settle(token, reply);
    while (settled && !game.board!.over && game.board!.current === CPU) {
      game.busy = true;
      render();
      await new Promise((r) => setTimeout(r, cpuDelayMs));
      settled = token === game.token && (await settle(token, engine.cpu(game.setup.level)));
    }
  }

  function reset(screen: "title" | "game", setup: MatchSetup) {
    const cleared = { board: null, view: CPU_MATCH, pvp: null, busy: false, error: "", resultDismissed: false };
    Object.assign(game, { ...cleared, screen, setup, token: game.token + 1, selection: new Selection() });
    render();
  }

  function start(setup: MatchSetup): Promise<void> {
    reset("game", setup);
    if (setup.mode === "pvp") return pvp.search(setup.division);
    return advance(game.token, engine.newGame(seed(), firstSeat(setup.first, random())));
  }

  function leaveGame() {
    if (game.setup.mode === "cpu") return reset("title", game.setup);
    if (game.pvp?.phase === "playing") {
      if (!window.confirm("対局を終了してタイトルに戻りますか？")) return;
      pvp.resign();
    }
    pvp.leave();
  }

  function onPlay({ id }: LegalMove) {
    Object.assign(game, { busy: true, error: "" });
    render();
    if (game.pvp === null) void advance(game.token, engine.play(id));
    else pvp.play(game.board!.turn, id);
  }

  function applyPvpStatus(next: PvpStatus) {
    if (next.phase === "idle") return reset("title", game.setup);
    const match = matchOf(next);
    const st = boardStateOf(match);
    if (st.turn !== game.board?.turn) game.selection = new Selection();
    const setup = { ...game.setup, division: match?.division ?? game.setup.division };
    Object.assign(game, { board: st, view: perspectiveOf(match), pvp: next, setup, busy: false, error: "" });
    render();
  }

  pvp.subscribe((event) => {
    if (event.type === "status") return applyPvpStatus(event.status);
    Object.assign(game, { busy: false, error: `エラー: ${rejectionText(event.code)}` });
    render();
  });
  render();
}

export function boot(root: HTMLElement, openEngine: () => Engine = () => new WorkerEngine()): void {
  try {
    mountApp(root, openEngine(), createPvpClient());
  } catch (e) {
    root.replaceChildren(errorBanner(errorText(e)));
  }
}
