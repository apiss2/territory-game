import { boardSvg } from "./board-view.js";
import { h } from "./dom.js";
import { createEngine, type Engine } from "./engine.js";
import { createPvpClient, type PvpClient, type PvpEvent, type PvpStatus } from "./pvp-client.js";
import { boardStateOf, clockText, matchOf, perspectiveOf, pvpPanel, rejectionText } from "./pvp-view.js";
import { fraction, mathLabel, variable } from "./math-view.js";
import type { BoardState, HistoryEntry, LegalMove } from "./state.js";
import {
  CPU,
  CPU_MATCH,
  LEVEL_NAMES,
  findMove,
  fmt,
  freshSelection,
  historyRow,
  previewInfo,
  relativeSeat,
  resolveFirst,
  resultSummary,
  scoresOf,
  sharesOf,
  toggleAxis,
  toggleCardSelection,
  toggleReciprocal,
  turnLabel,
  type Perspective,
  type Selection,
} from "./view-model.js";

const CLOCK_INTERVAL_MS = 250;

export interface AppOptions {
  cpuDelayMs?: number;
  random?: () => number;
  seed?: () => bigint;
}

function defaultSeed(): bigint {
  const b = new BigUint64Array(1);
  crypto.getRandomValues(b);
  return b[0];
}

export interface AppHandle {
  ready: Promise<void>;
}

export function mountApp(root: HTMLElement, engine: Engine, pvp: PvpClient, options: AppOptions = {}): AppHandle {
  const cpuDelayMs = options.cpuDelayMs ?? 400;
  const randomFn = options.random ?? Math.random;
  const seedFn = options.seed ?? defaultSeed;

  let state: BoardState | null = null;
  let view: Perspective = CPU_MATCH;
  let pvpStatus: PvpStatus | null = null;
  let busy = false;
  let clockTimer: ReturnType<typeof setInterval> | undefined;
  let gameToken = 0;
  let cpuLevel: 0 | 1 | 2 = 1;
  let guide = false;
  let sel: Selection = freshSelection();

  const elStatus = h("div", { id: "status", class: "status" });
  const elBoard = h("div", { id: "board", class: "board" });
  const elHand = h("div", { id: "hand", class: "cards" });
  const elControls = h("div", { id: "controls", class: "controls" });
  const elResult = h("div", { id: "result", class: "result", hidden: "" });
  const elHistory = h("ol", { id: "history", class: "history" });

  const elPvpMessage = h("span", { id: "pvp-message" });
  const elPvpRatings = h("span", { id: "pvp-ratings" });
  const elClock = h("strong", { id: "clock", class: "clock" });
  const btnCancel = h("button", { id: "pvp-cancel", type: "button" }, "キャンセル");
  const btnResign = h("button", { id: "pvp-resign", type: "button" }, "投了");
  const elPvp = h(
    "div",
    { id: "pvp", class: "panel pvp", hidden: "" },
    elPvpMessage,
    elPvpRatings,
    elClock,
    btnCancel,
    btnResign,
  );

  const selMode = h(
    "select",
    { id: "mode" },
    h("option", { value: "cpu", selected: "" }, "CPU 戦"),
    h("option", { value: "pvp" }, "対人戦"),
  );
  const selLevel = h(
    "select",
    { id: "level" },
    ...LEVEL_NAMES.map((n, i) => h("option", { value: String(i), ...(i === 1 ? { selected: "" } : {}) }, n)),
  );
  const selFirst = h(
    "select",
    { id: "first" },
    h("option", { value: "me" }, "あなた"),
    h("option", { value: "cpu" }, "CPU"),
    h("option", { value: "random", selected: "" }, "ランダム"),
  );
  const lblLevel = h("label", {}, "CPU ", selLevel);
  const lblFirst = h("label", {}, "先攻 ", selFirst);
  const chkGuide = h("input", { id: "guide", type: "checkbox" });
  const btnNew = h("button", { id: "new-game", type: "button", class: "primary" }, "新しいゲーム");
  const btnSettings = h(
    "button",
    { id: "settings-toggle", type: "button", class: "settings-toggle", "aria-expanded": "false" },
    "設定",
  );
  const elSettings = h(
    "section",
    { id: "settings", class: "settings" },
    h("label", {}, "モード ", selMode),
    lblLevel,
    lblFirst,
    h("label", { class: "check" }, chkGuide, " 補助輪"),
    btnNew,
  );

  function setSettingsOpen(open: boolean) {
    elSettings.classList.toggle("open", open);
    btnSettings.setAttribute("aria-expanded", String(open));
  }

  const elHandPanel = h("section", { id: "hand-panel", class: "panel" }, h("h2", {}, "手札"), elHand);
  const elHistoryPanel = h(
    "section",
    { id: "history-panel", class: "panel history-panel" },
    h("h2", {}, "履歴"),
    elHistory,
  );

  root.replaceChildren(
    h("header", {}, h("h1", {}, "1次関数陣取りゲーム"), btnSettings, elSettings),
    h(
      "main",
      { class: "layout" },
      h("div", { class: "left" }, elBoard),
      h("div", { class: "right" }, elPvp, elStatus, elResult, elHandPanel, elControls, elHistoryPanel),
    ),
  );

  function cardEl(st: BoardState, idx: number, enabled: boolean): HTMLButtonElement {
    const c = st.hands[view.seat][idx];
    const pos = sel.cards.indexOf(idx);
    const red = c.suit === "♥" || c.suit === "♦";
    const btn = h(
      "button",
      {
        type: "button",
        class: `card${red ? " red" : ""}${pos >= 0 ? " selected" : ""}`,
        "data-idx": String(idx),
        "data-value": String(c.value),
        ...(enabled ? {} : { disabled: "" }),
      },
      h("span", { class: "face" }, h("span", {}, c.label), h("span", { class: "suit" }, c.suit)),
      h("span", { class: "val" }, String(c.value)),
    );
    if (pos >= 0) btn.append(h("span", { class: "badge" }, pos === 0 ? "a" : "b"));
    btn.addEventListener("click", () => {
      sel.cards = toggleCardSelection(sel.cards, idx);
      render(state!);
    });
    return btn;
  }

  function renderEquationBuilder(st: BoardState, off: boolean) {
    const va = sel.cards.length > 0 ? st.hands[view.seat][sel.cards[0]].value : null;
    const vb = sel.cards.length > 1 ? st.hands[view.seat][sel.cards[1]].value : null;
    const swapped = sel.form === 2;
    const recip = sel.form === 1;

    const axisBtn = h(
      "button",
      {
        type: "button",
        id: "axis-toggle",
        class: `eq-btn${swapped ? " active" : ""}`,
        title: "x と y を入れ替え",
        ...(off ? { disabled: "" } : {}),
      },
      h("span", { class: "eq-term" }, variable(swapped ? "x" : "y")),
      h("span", { class: "eq-sub" }, "入替"),
    );
    axisBtn.addEventListener("click", () => {
      sel.form = toggleAxis(sel.form);
      render(state!);
    });

    const signBtn = (which: "sa" | "sb", zero: boolean) => {
      const cur = sel[which];
      const b = h(
        "button",
        {
          type: "button",
          id: `${which}-toggle`,
          class: "eq-btn eq-sign",
          "data-sign": String(cur),
          ...(off || zero ? { disabled: "" } : {}),
        },
        h("span", { class: "eq-term" }, cur > 0 ? "+" : "−"),
        h("span", { class: "eq-sub" }, "符号"),
      );
      b.addEventListener("click", () => {
        sel[which] = cur > 0 ? -1 : 1;
        render(state!);
      });
      return b;
    };

    const aLabel = va === null ? "a" : String(va);
    const recipBtn = h(
      "button",
      {
        type: "button",
        id: "recip-toggle",
        class: `eq-btn${recip ? " active" : ""}`,
        title: "傾きを逆数にする",
        ...(off || va === 0 ? { disabled: "" } : {}),
      },
      h("span", { class: `eq-term${va === null ? " empty" : ""}` }, recip ? fraction(aLabel) : aLabel),
      h("span", { class: "eq-sub" }, "逆数"),
    );
    recipBtn.addEventListener("click", () => {
      sel.form = toggleReciprocal(sel.form);
      render(state!);
    });

    const bSlot = h("span", { class: `eq-slot${vb !== null ? " filled" : ""}` }, vb === null ? "b" : String(vb));

    return h(
      "div",
      { class: "eq-builder" },
      axisBtn,
      h("span", { class: "eq-op" }, "="),
      signBtn("sa", va === 0),
      recipBtn,
      h("span", { class: "eq-var" }, variable(swapped ? "y" : "x")),
      signBtn("sb", vb === 0),
      bSlot,
    );
  }

  function renderControls(st: BoardState, move: LegalMove | null, myTurn: boolean) {
    const off = !myTurn || busy;
    const info = previewInfo(sel.cards.length, move);
    const play = h(
      "button",
      { id: "play-btn", type: "button", class: "primary", ...(off || !move ? { disabled: "" } : {}) },
      "線を引く",
    );
    play.addEventListener("click", () => void onPlay(move!));

    elControls.replaceChildren(
      renderEquationBuilder(st, off),
      h("div", { class: "eq-actions" }, play, h("span", { id: "preview-info", class: info.cls }, off ? "" : info.text)),
    );
  }

  function renderStatus(st: BoardState) {
    const turnNo = Math.min(st.turn + 1, st.rules.turns);
    const [mine, theirs] = scoresOf(st, view);
    const [myShare, theirShare] = sharesOf(st, view);
    elStatus.replaceChildren(
      h(
        "div",
        { class: "scores" },
        h("div", { class: "score me" }, h("span", {}, "あなた"), h("strong", { id: "score0" }, fmt(mine))),
        h("div", { class: "score cpu" }, h("span", {}, view.opponent), h("strong", { id: "score1" }, fmt(theirs))),
      ),
      h(
        "div",
        { class: "territory", title: "盤面に占める面積の割合" },
        h("span", { class: "me", style: `width: ${myShare}` }),
        h("span", { class: "cpu", style: `width: ${theirShare}` }),
      ),
      h(
        "div",
        { class: "meta" },
        h(
          "span",
          { id: "turn-text", class: st.current !== view.seat && !st.over ? "cpu-turn" : "" },
          turnLabel(st, view, busy && pvpStatus === null),
        ),
        h("span", { id: "turn" }, `ターン ${turnNo} / ${st.rules.turns}`),
        h("span", {}, `山札 ${st.deckCount} 枚`),
      ),
    );
  }

  function renderResult(st: BoardState) {
    if (!st.over) {
      elResult.hidden = true;
      return;
    }
    const res = resultSummary(st, view);
    elResult.hidden = false;
    elResult.textContent = res.text;
    elResult.className = res.cls;
  }

  function renderHands(st: BoardState, myTurn: boolean) {
    const canPick = myTurn && !busy;
    elHand.replaceChildren(...st.hands[view.seat].map((_, k) => cardEl(st, k, canPick)));
  }

  function historyItem(e: HistoryEntry): HTMLLIElement {
    const { who, label, cards, gain } = historyRow(e, view);
    return h(
      "li",
      { class: `p${relativeSeat(e.player, view)}` },
      h("span", { class: "who" }, who),
      label === null ? h("span", { class: "pass" }, "パス") : mathLabel(label),
      h("span", { class: "used" }, cards),
      h("span", { class: "gain" }, gain),
    );
  }

  function renderHistory(st: BoardState) {
    elHistory.replaceChildren(...[...st.history].reverse().map(historyItem));
  }

  function isUnmatched(): boolean {
    return pvpStatus !== null && matchOf(pvpStatus) === null;
  }

  function renderPvp() {
    elPvp.hidden = pvpStatus === null;
    const unmatched = isUnmatched();
    elStatus.hidden = unmatched;
    elControls.hidden = unmatched;
    elHandPanel.hidden = unmatched;
    elHistoryPanel.hidden = unmatched;
    const inProgress = pvpStatus?.phase === "searching" || pvpStatus?.phase === "playing";
    btnNew.disabled = inProgress;
    selMode.disabled = inProgress;
    if (!pvpStatus) return;
    const panel = pvpPanel(pvpStatus);
    elPvpMessage.textContent = panel.message;
    elPvpMessage.className = panel.alert ? "alert" : "";
    elPvpRatings.textContent = panel.ratings;
    btnCancel.hidden = !panel.canCancel;
    btnResign.hidden = !panel.canResign;
    renderClock();
  }

  function renderClock() {
    elClock.textContent = pvpStatus?.phase === "playing" ? clockText(pvpStatus.deadline, Date.now()) : "";
  }

  function canAct(st: BoardState): boolean {
    const online = pvpStatus === null || (pvpStatus.phase === "playing" && pvpStatus.online);
    return online && !st.over && st.current === view.seat;
  }

  function render(st: BoardState) {
    window.__tgState = st;
    window.__tgSeat = view.seat;
    const myTurn = canAct(st);
    const move = myTurn ? findMove(st, sel, view.seat) : null;
    elBoard.replaceChildren(boardSvg(st, guide ? move : null, view));
    renderPvp();
    btnNew.classList.toggle("primary", st.over || isUnmatched());
    renderStatus(st);
    renderResult(st);
    renderHands(st, myTurn);
    renderControls(st, move, myTurn);
    renderHistory(st);
  }

  function setState(st: BoardState) {
    state = st;
    render(st);
  }

  function reportError(e: unknown) {
    elResult.hidden = false;
    elResult.className = "result error";
    elResult.textContent = `エラー: ${e instanceof Error ? e.message : String(e)}`;
  }

  async function runCpuIfNeeded(token: number) {
    while (token === gameToken && state && !state.over && state.current === CPU) {
      busy = true;
      render(state!);
      await new Promise((r) => setTimeout(r, cpuDelayMs));
      if (token !== gameToken) return;
      try {
        const st = await engine.cpu(cpuLevel);
        if (token !== gameToken) return;
        busy = false;
        sel = freshSelection();
        setState(st);
      } catch (e) {
        busy = false;
        render(state!);
        reportError(e);
        return;
      }
    }
  }

  function onPlay(move: LegalMove) {
    if (pvpStatus === null) return playAgainstCpu(move);
    busy = true;
    render(state!);
    pvp.play(state!.turn, move.id);
  }

  async function playAgainstCpu(move: LegalMove) {
    busy = true;
    const token = gameToken;
    try {
      const st = await engine.play(move.id);
      if (token !== gameToken) return;
      sel = freshSelection();
      busy = false;
      setState(st);
    } catch (e) {
      busy = false;
      render(state!);
      reportError(e);
      return;
    }
    await runCpuIfNeeded(token);
  }

  function applyPvpStatus(status: PvpStatus) {
    const match = matchOf(status);
    const next = boardStateOf(match);
    if (next.turn !== state?.turn) sel = freshSelection();
    pvpStatus = status;
    guide = match?.division === "assisted";
    view = perspectiveOf(match);
    busy = false;
    clearInterval(clockTimer);
    if (status.phase === "playing") clockTimer = setInterval(renderClock, CLOCK_INTERVAL_MS);
    setState(next);
  }

  function onPvpEvent(event: PvpEvent) {
    if (event.type === "status") {
      applyPvpStatus(event.status);
      return;
    }
    busy = false;
    render(state!);
    reportError(rejectionText(event.code));
  }

  function startPvp(): Promise<void> {
    setSettingsOpen(false);
    gameToken++;
    sel = freshSelection();
    return pvp.search(chkGuide.checked ? "assisted" : "plain");
  }

  async function startCpuGame() {
    setSettingsOpen(false);
    const token = ++gameToken;
    busy = true;
    pvpStatus = null;
    renderPvp();
    cpuLevel = Number(selLevel.value) as 0 | 1 | 2;
    guide = chkGuide.checked;
    const first = resolveFirst(selFirst.value, randomFn());
    try {
      const st = await engine.newGame(seedFn(), first);
      if (token !== gameToken) return;
      sel = freshSelection();
      view = CPU_MATCH;
      busy = false;
      setState(st);
    } catch (e) {
      busy = false;
      reportError(e);
      return;
    }
    await runCpuIfNeeded(token);
  }

  btnSettings.addEventListener("click", () => setSettingsOpen(!elSettings.classList.contains("open")));
  btnNew.addEventListener("click", () => void (selMode.value === "pvp" ? startPvp() : startCpuGame()));
  btnCancel.addEventListener("click", () => pvp.leave());
  btnResign.addEventListener("click", () => {
    if (window.confirm("投了しますか？")) pvp.resign();
  });
  selMode.addEventListener("change", () => {
    const online = selMode.value === "pvp";
    lblLevel.hidden = online;
    lblFirst.hidden = online;
    btnNew.textContent = online ? "対戦相手を探す" : "新しいゲーム";
  });
  pvp.subscribe(onPvpEvent);

  return { ready: startCpuGame() };
}

export function boot(
  root: HTMLElement,
  engineFactory: () => Promise<Engine> = createEngine,
  pvpFactory: () => PvpClient = createPvpClient,
): Promise<void> {
  return engineFactory().then(
    (engine) => mountApp(root, engine, pvpFactory()).ready,
    (e) => {
      const el = document.createElement("div");
      el.id = "result";
      el.className = "result error";
      el.textContent = `エラー: ${e instanceof Error ? e.message : String(e)}`;
      root.replaceChildren(el);
    },
  );
}
