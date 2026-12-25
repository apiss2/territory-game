import { boardSvg } from "./board-view.js";
import { s } from "./dom.js";
import type { Division } from "./protocol.js";
import type { SharePost } from "./share.js";
import type { BoardState } from "./state.js";
import { DIVISION_NAMES, withParticle, type Perspective, type ResultSummary } from "./view-model.js";

const TITLE = "1次関数陣取りゲーム";
const CARD = { width: 1200, height: 675 };
const PIXELS = { width: 1600, height: 900 };
const BOARD = { x: 24, y: 24, width: 627, height: 627 };
const PANEL = { x: 675, y: 0, width: 525, height: 675 };
const CENTER = PANEL.x + PANEL.width / 2;
const SIDES = [
  { cls: "share-me", x: CENTER - 128 },
  { cls: "share-opponent", x: CENTER + 128 },
];

function text(x: number, y: number, cls: string, label: string): SVGTextElement {
  return s("text", { x, y, class: cls, "text-anchor": "middle" }, label);
}

function shareImage(st: BoardState, view: Perspective, division: Division, result: ResultSummary): SVGSVGElement {
  const board = boardSvg(st, null, view);
  for (const [name, value] of Object.entries(BOARD)) board.setAttribute(name, String(value));
  const [me, opponent] = result.sides;
  const scores = [{ ...me, name: "自分" }, opponent].map(({ name, area, share }, k) => {
    const { cls, x } = SIDES[k];
    return s(
      "g",
      { class: cls },
      text(x, 390, "share-label", name),
      text(x, 460, "share-area", area),
      text(x, 505, "share-label", share),
    );
  });
  return s(
    "svg",
    { ...PIXELS, viewBox: `0 0 ${CARD.width} ${CARD.height}`, class: "share-image" },
    s("rect", { ...CARD, class: "share-sheet" }),
    s("rect", { ...PANEL, class: "share-panel" }),
    board,
    text(CENTER, 110, "share-title", TITLE),
    text(CENTER, 155, "share-label", DIVISION_NAMES[division]),
    text(CENTER, 295, `share-heading ${result.outcome}`, result.heading),
    ...scores,
  );
}

function outcomeText(opponent: string, outcome: ResultSummary["outcome"]): string {
  const endings = { win: ["に", "勝ちました"], lose: ["に", "負けました"], draw: ["と", "引き分けました"] };
  const [particle, verb] = endings[outcome];
  return `${withParticle(opponent, particle)}${verb}`;
}

export function sharePost(st: BoardState, view: Perspective, division: Division, url: string): SharePost {
  const result = view.result(st);
  const [mine, theirs] = result.sides.map(({ area }) => area);
  return {
    text: [
      `${TITLE}（${DIVISION_NAMES[division]}）`,
      outcomeText(view.opponent, result.outcome),
      `${mine} 対 ${theirs}`,
      url,
    ].join("\n"),
    image: shareImage(st, view, division, result),
  };
}
