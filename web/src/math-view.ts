import { h } from "./dom.js";

const TOKENS = /\(1\/(\d+)\)|([xy])|-|[^xy(-]+/g;

export function variable(name: string): HTMLElement {
  return h("i", { class: "math-var" }, name);
}

export function fraction(denominator: string): HTMLElement {
  return h(
    "span",
    { class: "frac" },
    h("span", { class: "num" }, "1"),
    h("span", { class: "bar" }, "/"),
    h("span", { class: "den" }, denominator),
  );
}

export function mathLabel(label: string): HTMLElement {
  const nodes = [...label.matchAll(TOKENS)].map(([text, denominator, name]) => {
    if (denominator) return fraction(denominator);
    if (name) return variable(name);
    return text === "-" ? "−" : text;
  });
  return h("span", { class: "math" }, ...nodes);
}
