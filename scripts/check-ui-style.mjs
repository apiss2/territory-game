import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/i;
const SIDE_BORDER = /^border-(?:left|right|top|bottom|inline|block)(?:-(?:start|end))?(?:-width)?$/;
const SHADOW_OWNERS = /^(?:\.card\b[^\s]*|\.settings\.open)$/;

function declarationsOf(css) {
  const declarations = [];
  for (const block of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = block[1].split(",").map((s) => s.trim());
    const bodyStart = block.index + block[1].length + 1;
    for (const m of block[2].matchAll(/([\w-]+)\s*:\s*((?:"[^"]*"|'[^']*'|[^;"'])+)/g)) {
      const line = css.slice(0, bodyStart + m.index).split("\n").length;
      declarations.push({ selectors, prop: m[1].toLowerCase(), value: m[2].trim(), line });
    }
  }
  return declarations;
}

function hexChannels(value) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
  return [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16));
}

function isCream(value) {
  const rgb = hexChannels(value);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return b >= 215 && r >= g && g >= b && r - b >= 4;
}

function isPurple(value) {
  const rgb = hexChannels(value);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  const spread = Math.max(...rgb) - Math.min(...rgb);
  if (spread < 60 || b !== Math.max(...rgb)) return false;
  const hue = 240 + (60 * (r - g)) / spread;
  return hue >= 235 && hue <= 290;
}

function maxPx(value) {
  return Math.max(0, ...[...value.matchAll(/([\d.]+)px/g)].map((m) => Number(m[1])));
}

const isToken = (d) => d.prop.startsWith("--");
const withoutUrls = (value) => value.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/g, "");

const CSS_RULES = [
  ["グラデーションは使わない", (d) => /gradient\(/.test(withoutUrls(d.value))],
  ["すりガラス効果は使わない", (d) => /^(?:-webkit-)?backdrop-filter$/.test(d.prop)],
  [
    "片側だけの太い線で装飾しない",
    (d) => SIDE_BORDER.test(d.prop) && (maxPx(d.value) >= 2 || /\bthick\b/.test(d.value)),
  ],
  ["等幅フォントは使わない", (d) => /^(?:font|--)/.test(d.prop) && /monospace|Menlo|Consolas|Courier/i.test(d.value)],
  ["色は :root の変数で定義する", (d) => !isToken(d) && COLOR_LITERAL.test(withoutUrls(d.value))],
  ["クリーム色の面は使わない", (d) => isToken(d) && isCream(d.value)],
  ["紫・藍色は使わない", (d) => isToken(d) && isPurple(d.value)],
  ["transition: all は使わない", (d) => /^transition(?:-property)?$/.test(d.prop) && /\ball\b/.test(d.value)],
  ["無限に続くアニメーションは使わない", (d) => /^animation/.test(d.prop) && /\binfinite\b/.test(d.value)],
  [
    "影はカードと設定パネルだけに付ける",
    (d) => d.prop === "box-shadow" && d.value !== "none" && !d.selectors.every((s) => SHADOW_OWNERS.test(s)),
  ],
];

function scanCss(css) {
  return declarationsOf(css).flatMap((d) =>
    CSS_RULES.filter(([, broken]) => broken(d)).map(([message]) => ({ line: d.line, message })),
  );
}

function scanCopy(text) {
  return text
    .split("\n")
    .flatMap((line, k) =>
      /[ 　]・[ 　]/.test(line) ? [{ line: k + 1, message: "区切りの「・」で飾らず余白で分ける" }] : [],
    );
}

export function findStyleIssues(filePath, content) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".css") return scanCss(content);
  if (ext === ".ts" || ext === ".html") return scanCopy(content);
  return [];
}

function main(files) {
  const issues = files.flatMap((file) =>
    findStyleIssues(file, fs.readFileSync(file, "utf8")).map((i) => `${file}:${i.line}: ${i.message}`),
  );
  issues.forEach((issue) => console.error(issue));
  if (issues.length) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2));
}
