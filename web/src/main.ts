// 1次関数陣取りゲームの UI。ルール判定はすべてエンジン側で行い、ここでは描画と入力だけを扱う。
import { createEngine, type Engine, type LegalMove, type State } from "./engine.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const HUMAN = 0;
const CPU = 1;
const LEVEL_NAMES = ["弱い", "普通", "強い"];
const FORM_TEXT = ["y = ±ax ± b", "y = ±(1/a)x ± b", "x = ±ay ± b"];
const QUAD_TEXT = ["第1象限", "第2象限", "第3象限", "第4象限"];
const COLORS = ["#2f6fb5", "#c4473f"];

/** プレイヤーごとの選択状態。手札は i 番目のインデックスで持つ */
interface Selection {
  cards: number[]; // 1枚目が係数 a、2枚目が係数 b
  form: 0 | 1 | 2;
  sa: 1 | -1;
  sb: 1 | -1;
  quadrant: number;
}

let engine: Engine;
let state: State | null = null;
let busy = false; // CPU 思考中や通信中は操作を無効化する
let gameToken = 0; // 新しいゲームを始めたら古い CPU 呼び出しを無視するための世代番号
let cpuLevel: 0 | 1 | 2 = 1;
let sel: Selection = freshSelection();

function freshSelection(): Selection {
  return { cards: [], form: 0, sa: 1, sb: 1, quadrant: 0 };
}

// ---- DOM ヘルパ ----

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

const fmt = (v: number) => (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, "") || "0";

// ---- 初期レイアウト ----

const app = document.getElementById("app")!;
const elStatus = h("div", { id: "status", class: "status" });
const elBoard = h("div", { id: "board", class: "board" });
const elHand = h("div", { id: "hand", class: "cards" });
const elOppHand = h("div", { id: "opp-hand", class: "cards" });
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
  h("option", { value: "random" }, "ランダム"),
);
const chkEdges = h("input", { id: "edges", type: "checkbox" });
const btnNew = h("button", { id: "new-game", type: "button", class: "primary" }, "新しいゲーム");

app.append(
  h("header", {}, h("h1", {}, "1次関数陣取りゲーム")),
  h(
    "section",
    { class: "settings" },
    h("label", {}, "CPU の強さ ", selLevel),
    h("label", {}, "先攻 ", selFirst),
    h("label", { class: "check" }, chkEdges, " 盤面の端も辺に数える"),
    btnNew,
  ),
  h(
    "main",
    { class: "layout" },
    h("div", { class: "left" }, elBoard),
    h(
      "div",
      { class: "right" },
      elStatus,
      elResult,
      h("div", { class: "panel" }, h("h2", {}, "CPU の手札"), elOppHand),
      h("div", { class: "panel" }, h("h2", {}, "あなたの手札"), elHand),
      elControls,
      h("div", { class: "panel" }, h("h2", {}, "履歴"), elHistory),
    ),
  ),
);

// ---- 盤面の描画 ----

const R = 10;
const toPath = (ring: [number, number][]) =>
  ring.map(([x, y], k) => `${k === 0 ? "M" : "L"}${x} ${-y}`).join(" ") + " Z";

function renderBoard(st: State, preview: LegalMove | null) {
  const svg = s("svg", {
    viewBox: `${-R - 1.6} ${-R - 1.2} ${2 * R + 2.8} ${2 * R + 2.8}`,
    role: "img",
    "aria-label": "盤面",
    id: "board-svg",
  });
  const grid = s("g", { class: "grid" });
  for (let k = -R; k <= R; k++) {
    const major = k % 5 === 0;
    const cls = major ? "major" : "minor";
    grid.append(s("line", { x1: k, y1: -R, x2: k, y2: R, class: cls }));
    grid.append(s("line", { x1: -R, y1: k, x2: R, y2: k, class: cls }));
  }
  svg.append(s("rect", { x: -R, y: -R, width: 2 * R, height: 2 * R, class: "frame" }), grid);
  svg.append(s("line", { x1: -R, y1: 0, x2: R, y2: 0, class: "axis" }));
  svg.append(s("line", { x1: 0, y1: -R, x2: 0, y2: R, class: "axis" }));
  // 目盛りの数字（原点以外、2 刻み）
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

// ---- 手札・操作 ----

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
    const at = sel.cards.indexOf(idx);
    if (at >= 0) sel.cards.splice(at, 1);
    else if (sel.cards.length < 2) sel.cards.push(idx);
    else sel.cards[1] = idx; // 3枚目をクリックしたら b を差し替える
    render();
  });
  return btn;
}

function findMove(st: State): LegalMove | null {
  if (sel.cards.length !== 2) return null;
  const [i, j] = sel.cards;
  const va = st.hands[HUMAN][i].value;
  const vb = st.hands[HUMAN][j].value;
  const needQuad = st.opening;
  return (
    st.legal.find(
      (m) =>
        m.i === i &&
        m.j === j &&
        m.form === sel.form &&
        (va === 0 || m.sa === sel.sa) &&
        (vb === 0 || m.sb === sel.sb) &&
        (!needQuad || m.quadrant === sel.quadrant),
    ) ?? null
  );
}

function renderControls(st: State, move: LegalMove | null, myTurn: boolean) {
  const off = !myTurn || busy;
  const dis: Record<string, string> = off ? { disabled: "" } : {};
  const va = sel.cards.length > 0 ? st.hands[HUMAN][sel.cards[0]].value : null;
  const vb = sel.cards.length > 1 ? st.hands[HUMAN][sel.cards[1]].value : null;

  const forms = h(
    "div",
    { class: "row forms" },
    ...FORM_TEXT.map((t, k) => {
      const input = h("input", {
        type: "radio",
        name: "form",
        value: String(k),
        ...(sel.form === k ? { checked: "" } : {}),
        ...dis,
      });
      input.addEventListener("change", () => {
        sel.form = k as 0 | 1 | 2;
        render();
      });
      return h("label", { class: "radio" }, input, ` ${t}`);
    }),
  );

  const signBtn = (which: "sa" | "sb", zero: boolean) => {
    const cur = sel[which];
    const b = h(
      "button",
      {
        type: "button",
        id: `${which}-toggle`,
        class: "sign",
        "data-sign": String(cur),
        ...(off || zero ? { disabled: "" } : {}),
      },
      `${which === "sa" ? "a" : "b"}: ${cur > 0 ? "+" : "−"}`,
    );
    b.addEventListener("click", () => {
      sel[which] = cur > 0 ? -1 : 1;
      render();
    });
    return b;
  };
  const signs = h("div", { class: "row" }, signBtn("sa", va === 0), signBtn("sb", vb === 0));

  const children: Node[] = [h("h2", {}, "線を作る"), forms, signs];

  if (st.opening && myTurn) {
    const quads = h("div", { class: "row quads" }, h("span", {}, "初手の象限: "));
    QUAD_TEXT.forEach((t, k) => {
      const b = h(
        "button",
        {
          type: "button",
          class: `quad${sel.quadrant === k ? " selected" : ""}`,
          "data-quad": String(k),
          ...dis,
        },
        t,
      );
      b.addEventListener("click", () => {
        sel.quadrant = k;
        render();
      });
      quads.append(b);
    });
    children.push(quads);
  }

  let info: string;
  let infoCls = "info";
  if (sel.cards.length < 2) {
    info = "手札から2枚を選んでください（1枚目が a、2枚目が b）";
  } else if (move) {
    info = `${move.label}` + (move.gain > 0 ? `　獲得見込み +${fmt(move.gain)}` : "");
    infoCls += " ok";
  } else {
    info = "この組み合わせでは引けません";
    infoCls += " ng";
  }
  children.push(h("div", { id: "preview-info", class: infoCls }, info));

  const play = h(
    "button",
    { id: "play-btn", type: "button", class: "primary", ...(off || !move ? { disabled: "" } : {}) },
    "この線を引く",
  );
  play.addEventListener("click", () => void onPlay(move!));
  children.push(play);

  elControls.replaceChildren(...children);
}

// ---- 全体の再描画 ----

function render() {
  const st = state;
  if (!st) return;
  window.__tgState = st;
  const myTurn = !st.over && st.current === HUMAN;
  const move = myTurn ? findMove(st) : null;

  renderBoard(st, move);

  const turnNo = Math.min(st.turn + 1, st.rules.turns);
  let turnText: string;
  if (st.over) turnText = "終局";
  else if (st.current === HUMAN) turnText = "あなたの手番";
  else turnText = busy ? "CPU が考えています…" : "CPU の手番";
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
      h("span", { id: "turn-text", class: st.current === CPU && !st.over ? "cpu-turn" : "" }, turnText),
    ),
  );

  // 終局表示
  if (st.over) {
    const w = st.winner;
    const msg = w === HUMAN ? "あなたの勝ち" : w === CPU ? "CPU の勝ち" : "引き分け";
    elResult.hidden = false;
    elResult.textContent = `${msg}（${fmt(st.scores[0])} - ${fmt(st.scores[1])}）`;
    elResult.className = `result ${w === HUMAN ? "win" : w === CPU ? "lose" : "draw"}`;
  } else {
    elResult.hidden = true;
  }

  // 手札
  const canPick = myTurn && !busy;
  elHand.replaceChildren(...st.hands[HUMAN].map((_, k) => cardEl(st, k, canPick)));
  elOppHand.replaceChildren(
    ...st.hands[CPU].map(() => h("span", { class: "card back", "aria-label": "裏向きのカード" }, "")),
  );

  renderControls(st, move, myTurn);

  // 履歴（新しいものが上）
  const items = [...st.history].reverse().map((e) => {
    const who = e.player === HUMAN ? "あなた" : "CPU";
    if (e.type === "pass") return h("li", { class: `p${e.player}` }, `${who}: パス`);
    const gain = e.gained > 0 ? ` +${fmt(e.gained)}` : "";
    return h("li", { class: `p${e.player}` }, `${who}: ${e.label}（${e.cards.join(", ")}）${gain}`);
  });
  elHistory.replaceChildren(...items);
}

// ---- 進行 ----

function setState(st: State) {
  state = st;
  render();
}

async function onPlay(move: LegalMove) {
  if (busy || !state) return;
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
    reportError(e);
    render();
    return;
  }
  void runCpuIfNeeded(token);
}

async function runCpuIfNeeded(token: number) {
  while (token === gameToken && state && !state.over && state.current === CPU) {
    busy = true;
    render();
    await new Promise((r) => setTimeout(r, 400));
    if (token !== gameToken) return;
    try {
      const st = await engine.cpu(cpuLevel);
      if (token !== gameToken) return;
      busy = false;
      sel = freshSelection();
      setState(st);
    } catch (e) {
      busy = false;
      reportError(e);
      render();
      return;
    }
  }
  if (token === gameToken && busy) {
    busy = false;
    render();
  }
}

function randomSeed(): bigint {
  const b = new BigUint64Array(1);
  crypto.getRandomValues(b);
  return b[0];
}

async function startGame() {
  const token = ++gameToken;
  busy = true;
  cpuLevel = Number(selLevel.value) as 0 | 1 | 2;
  const f = selFirst.value;
  const first: 0 | 1 = f === "me" ? HUMAN : f === "cpu" ? CPU : (Math.random() < 0.5 ? HUMAN : CPU);
  try {
    const st = await engine.newGame(randomSeed(), first, chkEdges.checked);
    if (token !== gameToken) return;
    sel = freshSelection();
    busy = false;
    setState(st);
  } catch (e) {
    busy = false;
    reportError(e);
    return;
  }
  void runCpuIfNeeded(token);
}

function reportError(e: unknown) {
  console.error(e);
  elResult.hidden = false;
  elResult.className = "result error";
  elResult.textContent = `エラー: ${e instanceof Error ? e.message : String(e)}`;
}

btnNew.addEventListener("click", () => void startGame());
selLevel.addEventListener("change", () => {
  cpuLevel = Number(selLevel.value) as 0 | 1 | 2;
});

createEngine().then(
  (e) => {
    engine = e;
    void startGame();
  },
  (e) => reportError(e),
);
