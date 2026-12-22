import { describe, expect, it, vi } from "vitest";
import { equationBuilder, handCards } from "../src/equation-view.js";
import type { Card } from "../src/state.js";
import { Selection } from "../src/view-model.js";

const card = (suit: string, value: number): Card => ({
  rank: value || 12,
  label: value ? String(value) : "Q",
  suit,
  value,
});
const HAND = [card("♠", 3), card("♥", 5), card("♦", 0), card("♣", 7)];

function setup(choice: Partial<Pick<Selection, "cards" | "form" | "sa" | "sb">> = {}, enabled = true) {
  const selection = Object.assign(new Selection(), choice);
  const onChange = vi.fn();
  const props = { hand: HAND, selection, enabled, onChange };
  const builder = equationBuilder(props);
  const toggle = (id: string) => builder.querySelector<HTMLButtonElement>(`#${id}-toggle`)!;
  return { selection, onChange, cards: handCards(props), builder, toggle };
}

const IDS = ["axis", "sa", "recip", "sb"];

describe("hand cards", () => {
  it("marks red suits and the order of the selected cards", () => {
    const { cards } = setup({ cards: [2, 0] });
    expect(cards.map((c) => c.className)).toEqual(["card selected", "card red", "card red selected", "card"]);
    expect(cards.map((c) => c.querySelector(".badge")?.textContent)).toEqual(["b", undefined, "a", undefined]);
    expect(cards.map((c) => [c.dataset.idx, c.dataset.value, c.type, c.disabled])).toEqual([
      ["0", "3", "button", false],
      ["1", "5", "button", false],
      ["2", "0", "button", false],
      ["3", "7", "button", false],
    ]);
    expect(cards[2].querySelector(".face")!.innerHTML).toBe('<span>Q</span><span class="suit">♦</span>');
    expect(cards[2].querySelector(".val")!.textContent).toBe("0");
  });

  it("selects by click and refuses while disabled", () => {
    const active = setup();
    active.cards[3].click();
    expect(active.selection.cards).toEqual([3]);
    expect(active.onChange).toHaveBeenCalledTimes(1);
    const locked = setup({}, false);
    locked.cards[3].click();
    expect(locked.selection.cards).toEqual([]);
    expect(locked.onChange).not.toHaveBeenCalled();
  });
});

describe("equation builder", () => {
  it.each([
    [{}, "y入替=+符号a逆数x+符号b"],
    [{ cards: [0] }, "y入替=+符号3逆数x+符号b"],
    [{ cards: [0, 1], sa: -1 as const }, "y入替=−符号3逆数x+符号5"],
    [{ cards: [0, 1], form: 1 as const, sb: -1 as const }, "y入替=+符号1/3逆数x−符号5"],
    [{ form: 1 as const }, "y入替=+符号1/a逆数x+符号b"],
    [{ cards: [0, 1], form: 2 as const }, "x入替=+符号3逆数y+符号5"],
  ])("shows %o", (choice, text) => {
    expect(setup(choice).builder.textContent).toBe(text);
  });

  it("tells empty, filled, active, and signed parts apart", () => {
    const empty = setup();
    expect(empty.builder.className).toBe("eq-builder");
    expect(Array.from(empty.builder.children).map((el) => el.className)).toEqual([
      "eq-btn",
      "eq-op",
      "eq-btn eq-sign",
      "eq-btn",
      "eq-var",
      "eq-btn eq-sign",
      "eq-slot",
    ]);
    expect(empty.toggle("recip").firstElementChild!.className).toBe("eq-term empty");
    expect(IDS.map((id) => empty.toggle(id).lastElementChild!.className)).toEqual(Array(4).fill("eq-sub"));
    expect(["axis", "recip"].map((id) => empty.toggle(id).title)).toEqual(["x と y を入れ替え", "傾きを逆数にする"]);

    const filled = setup({ cards: [0, 1], form: 1, sa: -1 });
    expect(filled.builder.lastElementChild!.className).toBe("eq-slot filled");
    expect(IDS.map((id) => filled.toggle(id).firstElementChild!.className)).toEqual(Array(4).fill("eq-term"));
    expect([filled.toggle("axis").className, filled.toggle("recip").className]).toEqual(["eq-btn", "eq-btn active"]);
    expect([filled.toggle("sa").dataset.sign, filled.toggle("sb").dataset.sign]).toEqual(["-1", "1"]);
    const swapped = setup({ form: 2 });
    expect([swapped.toggle("axis").className, swapped.toggle("recip").className]).toEqual(["eq-btn active", "eq-btn"]);
  });

  it("disables only what has no effect on a zero coefficient", () => {
    const disabled = (cards: number[], enabled = true) => {
      const { toggle } = setup({ cards }, enabled);
      return IDS.filter((id) => toggle(id).disabled);
    };
    expect(disabled([])).toEqual([]);
    expect(disabled([0, 1])).toEqual([]);
    expect(disabled([2, 1])).toEqual(["sa", "recip"]);
    expect(disabled([1, 2])).toEqual(["sb"]);
    expect(disabled([0, 1], false)).toEqual(IDS);
  });

  it.each([
    ["axis", { form: 2 }, { form: 0 }],
    ["recip", { form: 1 }, { form: 0 }],
    ["sa", { sa: -1 }, { sa: 1 }],
    ["sb", { sb: -1 }, { sb: 1 }],
  ])("switches %s back and forth", (id, changed, restored) => {
    const first = setup();
    first.toggle(id).click();
    expect(first.selection).toEqual(Object.assign(new Selection(), changed));
    expect(first.onChange).toHaveBeenCalledTimes(1);
    const second = setup(first.selection);
    second.toggle(id).click();
    expect(second.selection).toEqual(Object.assign(new Selection(), restored));
  });
});
