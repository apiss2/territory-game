import { button, h, type Attrs } from "./dom.js";
import { fraction, variable } from "./math-view.js";
import type { Card } from "./state.js";
import type { Selection } from "./view-model.js";

export interface HandProps {
  hand: Card[];
  selection: Selection;
  enabled: boolean;
  onChange: () => void;
}

export function handCards({ hand, selection, enabled, onChange }: HandProps): HTMLButtonElement[] {
  return hand.map(({ suit, label, value }, idx) => {
    const pos = selection.cards.indexOf(idx);
    const red = suit === "♥" || suit === "♦";
    const click = () => {
      selection.toggleCard(idx);
      onChange();
    };
    return button(
      {
        class: `card${red ? " red" : ""}${pos >= 0 ? " selected" : ""}`,
        "data-idx": idx,
        "data-value": value,
        disabled: !enabled,
        click,
      },
      h("span", { class: "face" }, h("span", {}, label), h("span", { class: "suit" }, suit)),
      h("span", { class: "val" }, String(value)),
      ...(pos >= 0 ? [h("span", { class: "badge" }, "ab"[pos])] : []),
    );
  });
}

export function equationBuilder({ hand, selection, enabled, onChange }: HandProps): HTMLElement {
  const [a, b] = [0, 1].map((k) => hand[selection.cards[k]]?.value);
  const swapped = selection.form === 2;
  const reciprocal = selection.form === 1;
  const slope = a === undefined ? "a" : String(a);

  const toggle = (id: string, caption: string, attrs: Attrs, term: Element, change: () => void) => {
    const click = () => {
      change();
      onChange();
    };
    const all = { id: `${id}-toggle`, ...attrs, disabled: !enabled || attrs.disabled === true, click };
    return button(all, term, h("span", { class: "eq-sub" }, caption));
  };
  const sign = (which: "sa" | "sb", value: number | undefined) => {
    const current = selection[which];
    return toggle(
      which,
      "符号",
      { class: "eq-btn eq-sign", "data-sign": current, disabled: value === 0 },
      h("span", { class: "eq-term" }, current > 0 ? "+" : "−"),
      () => (selection[which] = current > 0 ? -1 : 1),
    );
  };

  return h(
    "div",
    { class: "eq-builder" },
    toggle(
      "axis",
      "入替",
      { class: `eq-btn${swapped ? " active" : ""}`, title: "x と y を入れ替え" },
      h("span", { class: "eq-term" }, variable(swapped ? "x" : "y")),
      () => selection.toggleForm(2),
    ),
    h("span", { class: "eq-op" }, "="),
    sign("sa", a),
    toggle(
      "recip",
      "逆数",
      { class: `eq-btn${reciprocal ? " active" : ""}`, title: "傾きを逆数にする", disabled: a === 0 },
      h("span", { class: `eq-term${a === undefined ? " empty" : ""}` }, reciprocal ? fraction(slope) : slope),
      () => selection.toggleForm(1),
    ),
    h("span", { class: "eq-var" }, variable(swapped ? "y" : "x")),
    sign("sb", b),
    h("span", { class: `eq-slot${b === undefined ? "" : " filled"}` }, b === undefined ? "b" : String(b)),
  );
}
