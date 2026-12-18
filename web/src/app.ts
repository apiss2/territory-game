import { createEngine, type Engine, type LegalMove, type State } from "./engine.js";
import {
  COLORS,
  CPU,
  HUMAN,
  LEVEL_NAMES,
  findMove,
  fmt,
  freshSelection,
  historyLine,
  previewInfo,
  resolveFirst,
  resultSummary,
  toPath,
  toggleAxis,
  toggleCardSelection,
  toggleReciprocal,
  turnLabel,
  type Selection,
} from "./view-model.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const R = 10;

export interface AppOptions {
  cpuDelayMs?: number;
  random?: () => number;
  seed?: () => bigint;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

function s<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  ...children: (Node | string)[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

function defaultSeed(): bigint {
  const b = new BigUint64Array(1);
  crypto.getRandomValues(b);
  return b[0];
}

export interface AppHandle {
  ready: Promise<void>;
}

export function mountApp(root: HTMLElement, engine: Engine, options: AppOptions = {}): AppHandle {
  const cpuDelayMs = options.cpuDelayMs ?? 400;
  const randomFn = options.random ?? Math.random;
  const seedFn = options.seed ?? defaultSeed;

  let state: State | null = null;
  let busy = false;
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
  const chkGuide = h("input", { id: "guide", type: "checkbox" });
  const btnNew = h("button", { id: "new-game", type: "button", class: "primary" }, "新しいゲーム");
  const btnSettings = h(
    "button",
    { id: "settings-toggle", type: "button", class: "settings-toggle", "aria-expanded": "false" },
    "設定",
  );
  const elSettings = h(
    "section",
    { id: "settings", class: "settings", hidden: "" },
    h("label", {}, "CPU ", selLevel),
    h("label", {}, "先攻 ", selFirst),
    h("label", { class: "check" }, chkGuide, " 補助輪"),
    btnNew,
  );

  function setSettingsOpen(open: boolean) {
    elSettings.hidden = !open;
    btnSettings.setAttribute("aria-expanded", String(open));
  }

  root.replaceChildren(
    h("header", {}, h("h1", {}, "1次関数陣取りゲーム"), btnSettings),
    elSettings,
    h(
      "main",
      { class: "layout" },
      h("div", { class: "left" }, elBoard),
      h(
        "div",
        { class: "right" },
        elStatus,
        elResult,
        h("div", { class: "panel" }, h("h2", {}, "手札"), elHand),
        elControls,
        h("div", { class: "panel" }, h("h2", {}, "履歴"), elHistory),
      ),
    ),
  );

  function renderBoard(st: State, preview: LegalMove | null) {
    const svg = s("svg", {
      viewBox: `${-R - 1.6} ${-R - 1.2} ${2 * R + 2.8} ${2 * R + 2.8}`,
      role: "img",
      "aria-label": "盤面",
      id: "board-svg",
    });
    const grid = s("g", { class: "grid" });
    for (let k = -R; k <= R; k++) {
      const cls = k % 5 === 0 ? "major" : "minor";
      grid.append(s("line", { x1: k, y1: -R, x2: k, y2: R, class: cls }));
      grid.append(s("line", { x1: -R, y1: k, x2: R, y2: k, class: cls }));
    }
    svg.append(s("rect", { x: -R, y: -R, width: 2 * R, height: 2 * R, class: "frame" }), grid);
    svg.append(s("line", { x1: -R, y1: 0, x2: R, y2: 0, class: "axis" }));
    svg.append(s("line", { x1: 0, y1: -R, x2: 0, y2: R, class: "axis" }));
    for (let k = -R; k <= R; k += 2) {
      if (k === 0) continue;
      svg.append(s("text", { x: k, y: 0.75, class: "tick", "text-anchor": "middle" }, String(k)));
      svg.append(s("text", { x: -0.25, y: -k + 0.2, class: "tick", "text-anchor": "end" }, String(k)));
    }
    svg.append(s("text", { x: R + 0.9, y: 0.25, class: "axis-label" }, "x"));
    svg.append(s("text", { x: 0.3, y: -R - 0.5, class: "axis-label" }, "y"));
    svg.append(s("text", { x: -0.3, y: 0.75, class: "tick", "text-anchor": "end" }, "0"));

    const claims = s("g", { class: "claims" });
    for (const c of st.claims) {
      claims.append(
        s("path", {
          d: c.rings.map(toPath).join(" "),
          "fill-rule": "evenodd",
          fill: COLORS[c.owner],
          "fill-opacity": 0.3,
          stroke: "none",
        }),
      );
    }
    svg.append(claims);

    const segs = s("g", { class: "segments" });
    st.segments.forEach((sg, k) => {
      const last = k === st.segments.length - 1;
      const line = s("line", {
        x1: sg.x1,
        y1: -sg.y1,
        x2: sg.x2,
        y2: -sg.y2,
        stroke: COLORS[sg.owner],
        "stroke-width": last ? 0.28 : 0.14,
        "stroke-linecap": "round",
      });
      line.append(s("title", {}, `${sg.owner === HUMAN ? "あなた" : "CPU"}: ${sg.label}`));
      segs.append(line);
    });
    svg.append(segs);

    if (preview) {
      svg.append(
        s("line", {
          x1: preview.x1,
          y1: -preview.y1,
          x2: preview.x2,
          y2: -preview.y2,
          class: "preview",
          stroke: COLORS[HUMAN],
        }),
      );
    }
    elBoard.replaceChildren(svg);
  }

  function cardEl(st: State, idx: number, enabled: boolean): HTMLButtonElement {
    const c = st.hands[HUMAN][idx];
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
      h("span", { class: "face" }, `${c.suit}${c.label}`),
      h("span", { class: "val" }, `=${c.value}`),
    );
    if (pos >= 0) btn.append(h("span", { class: "badge" }, pos === 0 ? "a" : "b"));
    btn.addEventListener("click", () => {
      sel.cards = toggleCardSelection(sel.cards, idx);
      render();
    });
    return btn;
  }

  function renderEquationBuilder(st: State, off: boolean) {
    const va = sel.cards.length > 0 ? st.hands[HUMAN][sel.cards[0]].value : null;
    const vb = sel.cards.length > 1 ? st.hands[HUMAN][sel.cards[1]].value : null;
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
      swapped ? "x" : "y",
      h("span", { class: "eq-sub" }, "⇄"),
    );
    axisBtn.addEventListener("click", () => {
      sel.form = toggleAxis(sel.form);
      render();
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
        cur > 0 ? "+" : "−",
      );
      b.addEventListener("click", () => {
        sel[which] = cur > 0 ? -1 : 1;
        render();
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
      recip ? `1/${aLabel}` : aLabel,
      h("span", { class: "eq-sub" }, "1/a"),
    );
    recipBtn.addEventListener("click", () => {
      sel.form = toggleReciprocal(sel.form);
      render();
    });

    const bSlot = h("span", { class: `eq-slot${vb !== null ? " filled" : ""}` }, vb === null ? "b" : String(vb));

    return h(
      "div",
      { class: "eq-builder" },
      axisBtn,
      h("span", { class: "eq-op" }, "="),
      signBtn("sa", va === 0),
      recipBtn,
      h("span", { class: "eq-var" }, swapped ? "y" : "x"),
      signBtn("sb", vb === 0),
      bSlot,
    );
  }

  function renderControls(st: State, move: LegalMove | null, myTurn: boolean) {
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
      h("div", { class: "eq-actions" }, play, h("span", { id: "preview-info", class: info.cls }, info.text)),
    );
  }

  function renderStatus(st: State) {
    const turnNo = Math.min(st.turn + 1, st.rules.turns);
    elStatus.replaceChildren(
      h(
        "div",
        { class: "scores" },
        h("div", { class: "score me" }, h("span", {}, "あなた"), h("strong", { id: "score0" }, fmt(st.scores[0]))),
        h("div", { class: "score cpu" }, h("span", {}, "CPU"), h("strong", { id: "score1" }, fmt(st.scores[1]))),
      ),
      h(
        "div",
        { class: "meta" },
        h("span", { id: "turn" }, `ターン ${turnNo} / ${st.rules.turns}`),
        h("span", {}, `山札 ${st.deckCount} 枚`),
        h("span", { id: "turn-text", class: st.current === CPU && !st.over ? "cpu-turn" : "" }, turnLabel(st, busy)),
      ),
    );
  }

  function renderResult(st: State) {
    if (!st.over) {
      elResult.hidden = true;
      return;
    }
    setSettingsOpen(true);
    const res = resultSummary(st);
    elResult.hidden = false;
    elResult.textContent = res.text;
    elResult.className = res.cls;
  }

  function renderHands(st: State, myTurn: boolean) {
    const canPick = myTurn && !busy;
    elHand.replaceChildren(...st.hands[HUMAN].map((_, k) => cardEl(st, k, canPick)));
  }

  function renderHistory(st: State) {
    const items = [...st.history].reverse().map((e) => h("li", { class: `p${e.player}` }, historyLine(e)));
    elHistory.replaceChildren(...items);
  }

  function render() {
    const st = state;
    window.__tgState = st!;
    const myTurn = !st!.over && st!.current === HUMAN;
    const move = myTurn ? findMove(st!, sel) : null;
    renderBoard(st!, guide ? move : null);
    renderStatus(st!);
    renderResult(st!);
    renderHands(st!, myTurn);
    renderControls(st!, move, myTurn);
    renderHistory(st!);
  }

  function setState(st: State) {
    state = st;
    render();
  }

  function reportError(e: unknown) {
    elResult.hidden = false;
    elResult.className = "result error";
    elResult.textContent = `エラー: ${e instanceof Error ? e.message : String(e)}`;
  }

  async function runCpuIfNeeded(token: number) {
    while (token === gameToken && state && !state.over && state.current === CPU) {
      busy = true;
      render();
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
        render();
        reportError(e);
        return;
      }
    }
  }

  async function onPlay(move: LegalMove) {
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
      render();
      reportError(e);
      return;
    }
    await runCpuIfNeeded(token);
  }

  async function startGame() {
    setSettingsOpen(false);
    const token = ++gameToken;
    busy = true;
    cpuLevel = Number(selLevel.value) as 0 | 1 | 2;
    guide = chkGuide.checked;
    const first = resolveFirst(selFirst.value, randomFn());
    try {
      const st = await engine.newGame(seedFn(), first);
      if (token !== gameToken) return;
      sel = freshSelection();
      busy = false;
      setState(st);
    } catch (e) {
      busy = false;
      reportError(e);
      return;
    }
    await runCpuIfNeeded(token);
  }

  btnSettings.addEventListener("click", () => setSettingsOpen(elSettings.hidden));
  btnNew.addEventListener("click", () => void startGame());

  return { ready: startGame() };
}

export function boot(root: HTMLElement, engineFactory: () => Promise<Engine> = createEngine): Promise<void> {
  return engineFactory().then(
    (engine) => mountApp(root, engine).ready,
    (e) => {
      const el = document.createElement("div");
      el.id = "result";
      el.className = "result error";
      el.textContent = `エラー: ${e instanceof Error ? e.message : String(e)}`;
      root.replaceChildren(el);
    },
  );
}
