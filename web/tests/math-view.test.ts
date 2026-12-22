import { describe, expect, it } from "vitest";
import { fraction, mathLabel } from "../src/math-view.js";

describe("math-view", () => {
  it.each([
    ["y = 5", "y = 5", ["y"], []],
    ["x = -10y - 7", "x = −10y − 7", ["x", "y"], []],
    ["y = -(1/9)x - 10", "y = −1/9x − 10", ["y", "x"], ["9"]],
    ["y = (1/10)x + 4", "y = 1/10x + 4", ["y", "x"], ["10"]],
  ])("typesets %s", (label, text, variables, denominators) => {
    const el = mathLabel(label);
    expect(el.textContent).toBe(text);
    expect(Array.from(el.querySelectorAll(".math-var")).map((e) => e.textContent)).toEqual(variables);
    expect(Array.from(el.querySelectorAll(".frac .den")).map((e) => e.textContent)).toEqual(denominators);
  });

  it("stacks a unit fraction", () => {
    expect(Array.from(fraction("a").children).map((e) => [e.className, e.textContent])).toEqual([
      ["num", "1"],
      ["bar", "/"],
      ["den", "a"],
    ]);
  });
});
