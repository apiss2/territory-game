import { h } from "./dom.js";
import { mathLabel } from "./math-view.js";
import type { BoardState, HistoryEntry } from "./state.js";
import { fmt, type Perspective } from "./view-model.js";

export function statusPanel(st: BoardState, view: Perspective, thinking: boolean): HTMLElement[] {
  const { turns } = st.rules;
  const scores = view.scores(st).map(fmt);
  const shares = view.shares(st);
  const sides = [
    ["me", "あなた"],
    ["cpu", view.opponent],
  ];
  const waiting = st.current !== view.seat && !st.over;
  return [
    h(
      "div",
      { class: "scores" },
      ...sides.map(([cls, name], k) =>
        h("div", { class: `score ${cls}` }, h("span", {}, name), h("strong", { id: `score${k}` }, scores[k])),
      ),
    ),
    h(
      "div",
      { class: "territory", title: "盤面に占める面積の割合" },
      ...sides.map(([cls], k) => h("span", { class: cls, style: `width: ${shares[k]}` })),
    ),
    h(
      "div",
      { class: "meta" },
      h("span", { id: "turn-text", class: waiting ? "cpu-turn" : "" }, view.turnLabel(st, thinking)),
      h("span", { id: "turn" }, `ターン ${Math.min(st.turn + 1, turns)} / ${turns}`),
      h("span", {}, `山札 ${st.deckCount} 枚`),
    ),
  ];
}

export function historyItem(e: HistoryEntry, view: Perspective): HTMLLIElement {
  const { who, label, cards, gain } = view.historyRow(e);
  return h(
    "li",
    { class: `p${view.relative(e.player)}` },
    h("span", { class: "who" }, who),
    label === null ? h("span", { class: "pass" }, "パス") : mathLabel(label),
    h("span", { class: "used" }, cards),
    h("span", { class: "gain" }, gain),
  );
}
