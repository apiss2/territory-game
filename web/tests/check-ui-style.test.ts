import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { findStyleIssues } from "../../scripts/check-ui-style.mjs";
import { COLORS } from "../src/view-model.js";

const messages = (css: string) => findStyleIssues("a.css", css).map((i: { message: string }) => i.message);

describe("check-ui-style", () => {
  it.each([
    ["グラデーション", ".a { background: linear-gradient(red, blue); }"],
    ["グラデーション", ":root { --bg: radial-gradient(red, blue); }"],
    ["すりガラス", ".a { backdrop-filter: blur(4px); }"],
    ["片側だけ", ".a { border-left: 5px solid var(--me); }"],
    ["片側だけ", ".a { border-top-width: 2px; }"],
    ["片側だけ", ".a { border-inline-start: thick solid; }"],
    ["等幅", ".a { font-family: ui-monospace, Menlo, monospace; }"],
    ["等幅", ":root { --code: Consolas; }"],
    ["色は", ".a { color: #fff; }"],
    ["色は", ".a { border: 1px solid rgb(0 0 0 / 0.2); }"],
    ["色は", "@media (max-width: 9px) { .a { fill: #123456; } }"],
    ["クリーム色", ":root { --bg: #f4f2ed; }"],
    ["クリーム色", ":root { --panel: #fffdf8; }"],
    ["紫", ":root { --accent: #6366f1; }"],
    ["紫", ":root { --accent: #a855f7; }"],
    ["transition", ".a { transition: all 0.2s; }"],
    ["無限", ".a { animation: pulse 1s infinite; }"],
    ["影は", ".panel { box-shadow: 0 1px 2px var(--shadow); }"],
    ["影は", ".result-card { box-shadow: 0 1px 2px var(--shadow); }"],
    ["影は", ".settings.open { box-shadow: 0 1px 2px var(--shadow); }"],
    ["影は", ".card, .panel { box-shadow: 0 1px 2px var(--shadow); }"],
  ])("rejects %s: %s", (message, css) => {
    const found = messages(css);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(message);
  });

  it.each([
    ".a { border-left: 1px solid var(--rule); }",
    ".a { border-top: 0; }",
    ".a { border: 2px solid var(--me); }",
    ':root { --math: "Cambria", serif; }',
    ":root { --me: #1f56a8; --cpu: #b4321a; --sheet: #fdfefe; --white: #fff; --notice: #fbe9c6; }",
    ".a { background: var(--sheet) url(\"data:image/svg+xml,%3Csvg fill='#fff'/%3E\"); }",
    ".a { transition: transform 0.1s; animation: draw 1s 1; }",
    ".card.selected:hover { box-shadow: 0 1px 2px var(--shadow); }",
    ".panel { box-shadow: none; }",
  ])("accepts %s", (css) => {
    expect(messages(css)).toEqual([]);
  });

  it("reports the line of each declaration", () => {
    const css = ".a {\n  color: var(--ink);\n  color: #000;\n}\n@media print {\n  .b {\n    color: #111;\n  }\n}\n";
    expect(findStyleIssues("a.css", css).map((i: { line: number }) => i.line)).toEqual([3, 7]);
  });

  it("rejects decorative separators only in UI sources", () => {
    expect(findStyleIssues("a.ts", 'x;\nconst t = "a ・ b";')).toHaveLength(1);
    expect(findStyleIssues("a.html", "<p>a　・　b</p>")).toHaveLength(1);
    expect(findStyleIssues("a.ts", 'const t = "紫・藍色";')).toEqual([]);
    expect(findStyleIssues("a.md", "a ・ b")).toEqual([]);
  });

  it("keeps the stylesheet clean and its player colors equal to the board colors", () => {
    const css = fs.readFileSync("style.css", "utf8");
    expect(findStyleIssues("style.css", css)).toEqual([]);
    expect(["me", "cpu"].map((name) => new RegExp(`--${name}: (#\\w+);`).exec(css)?.[1])).toEqual([...COLORS]);
  });
});
