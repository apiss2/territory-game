import { button, h } from "./dom.js";
import type { Division } from "./protocol.js";
import type { Level } from "./state.js";
import { DIVISION_NAMES, LEVEL_NAMES, type FirstChoice } from "./view-model.js";

export type Mode = "cpu" | "pvp";

export interface MatchSetup {
  mode: Mode;
  division: Division;
  level: Level;
  first: FirstChoice;
}

interface Option<V> {
  value: V;
  name: string;
  hint?: string;
}

const MODES: Option<Mode>[] = [
  { value: "cpu", name: "CPU 対戦" },
  { value: "pvp", name: "対人戦" },
];

const DIVISIONS: Option<Division>[] = [
  { value: "plain", name: DIVISION_NAMES.plain, hint: "補助線なし" },
  { value: "assisted", name: DIVISION_NAMES.assisted, hint: "補助線あり" },
];

const LEVELS = LEVEL_NAMES.map((name, level): Option<Level> => ({ value: level as Level, name }));

const FIRSTS: Option<FirstChoice>[] = [
  { value: "random", name: "ランダム" },
  { value: "me", name: "あなた" },
  { value: "cpu", name: "CPU" },
];

class Choice<V extends string | number> {
  readonly element: HTMLFieldSetElement;
  value: V;

  constructor(id: string, legend: string, options: Option<V>[], initial: V, onChange: () => void = () => {}) {
    this.value = initial;
    const inputs = options.map(({ value }) => {
      const change = () => {
        this.value = value;
        onChange();
      };
      return h("input", { type: "radio", id: `${id}-${value}`, name: id, value, checked: value === initial, change });
    });
    const labels = options.map(({ name, hint }, k) =>
      h("label", { class: "option" }, inputs[k], name, ...(hint ? [h("small", {}, hint)] : [])),
    );
    this.element = h("fieldset", { id }, h("legend", {}, legend), h("div", { class: "options" }, ...labels));
  }
}

export class TitleView {
  private readonly mode = new Choice("mode", "対戦", MODES, "cpu", () => this.showMode());
  private readonly division = new Choice("division", "モード", DIVISIONS, "plain");
  private readonly level = new Choice("level", "CPU", LEVELS, 1);
  private readonly first = new Choice("first", "先攻", FIRSTS, "random");
  private readonly start = button({ id: "start", class: "primary", click: () => this.onStart() }, "対局を始める");
  readonly element = h(
    "main",
    { id: "title", class: "title" },
    h("h1", {}, "1次関数陣取りゲーム"),
    this.mode.element,
    this.division.element,
    this.level.element,
    this.first.element,
    this.start,
  );

  constructor(private readonly onStart: () => void) {}

  get setup(): MatchSetup {
    const { mode, division, level, first } = this;
    return { mode: mode.value, division: division.value, level: level.value, first: first.value };
  }

  private showMode(): void {
    const online = this.mode.value === "pvp";
    for (const { element } of [this.level, this.first]) element.hidden = online;
    this.start.textContent = online ? "対戦相手を探す" : "対局を始める";
  }
}
