import { button, h } from "./dom.js";
import type { Division } from "./protocol.js";
import type { Level, Seat } from "./state.js";
import { LEVEL_NAMES, firstSeat } from "./view-model.js";

function select(id: string, options: string[][], selected: string, change: () => void = () => {}): HTMLSelectElement {
  const items = options.map(([value, text]) => h("option", { value, selected: value === selected }, text));
  return h("select", { id, change }, ...items);
}

export class SettingsPanel {
  private readonly modes = [
    ["cpu", "CPU 戦"],
    ["pvp", "対人戦"],
  ];
  private readonly firsts = [
    ["me", "あなた"],
    ["cpu", "CPU"],
    ["random", "ランダム"],
  ];
  private readonly mode = select("mode", this.modes, "cpu", () => this.showMode());
  private readonly levels = LEVEL_NAMES.map((name, level) => [String(level), name]);
  private readonly levelChoice = select("level", this.levels, "1");
  private readonly firstChoice = select("first", this.firsts, "random");
  private readonly guide = h("input", { id: "guide", type: "checkbox" });
  private readonly cpuOnly = [h("label", {}, "CPU ", this.levelChoice), h("label", {}, "先攻 ", this.firstChoice)];
  private readonly start = button({ id: "new-game", class: "primary", click: () => this.onStart() }, "新しいゲーム");
  readonly element = h(
    "section",
    { id: "settings", class: "settings" },
    h("label", {}, "モード ", this.mode),
    ...this.cpuOnly,
    h("label", { class: "check" }, this.guide, " 補助輪"),
    this.start,
  );
  readonly toggle = button(
    {
      id: "settings-toggle",
      class: "settings-toggle",
      "aria-expanded": "false",
      click: () => this.setOpen(!this.element.classList.contains("open")),
    },
    "設定",
  );

  constructor(private readonly onStart: () => void) {}

  get online(): boolean {
    return this.mode.value === "pvp";
  }

  get level(): Level {
    return Number(this.levelChoice.value) as Level;
  }

  get division(): Division {
    return this.guide.checked ? "assisted" : "plain";
  }

  first(rand: number): Seat {
    return firstSeat(this.firstChoice.value, rand);
  }

  setOpen(open: boolean): void {
    this.element.classList.toggle("open", open);
    this.toggle.setAttribute("aria-expanded", String(open));
  }

  setLocked(locked: boolean): void {
    this.start.disabled = locked;
    this.mode.disabled = locked;
  }

  emphasizeStart(emphasized: boolean): void {
    this.start.classList.toggle("primary", emphasized);
  }

  private showMode(): void {
    for (const label of this.cpuOnly) label.hidden = this.online;
    this.start.textContent = this.online ? "対戦相手を探す" : "新しいゲーム";
  }
}
