import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../web/package.json"));
const ts = require("typescript");

const TOKENS = {
  rs: /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|\br(#*)"[\s\S]*?"\2|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[^\n][^'\n]*|[^\\])'/g,
  css: /(\/\*[\s\S]*?(?:\*\/|$))|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
  html: /(<!--[\s\S]*?(?:-->|$))/g,
  sh: /^#![^\n]*|\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|(?<![^\s;])(#[^\n]*)/g,
};
const SCRIPT = /^[cm]?[jt]sx?$/;

function scriptComments(text) {
  const source = ts.createSourceFile("file.ts", text, ts.ScriptTarget.Latest, true);
  const found = new Set();
  const collect = (pos, end) => {
    const ranges = [ts.getLeadingCommentRanges(text, pos), ts.getTrailingCommentRanges(text, end)];
    for (const range of ranges.flat()) if (range) found.add(range.pos);
  };
  const visit = (node) => {
    collect(node.pos, node.end);
    ts.forEachChild(node, visit);
  };
  visit(source);
  collect(0, text.length);
  return [...found].sort((a, b) => a - b);
}

function tokenComments(tokens, text) {
  return [...text.matchAll(tokens)].filter(([, comment]) => comment).map((match) => match.index);
}

export function findComments(filePath, content) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const tokens = TOKENS[ext];
  const positions = SCRIPT.test(ext) ? scriptComments(content) : tokens ? tokenComments(tokens, content) : [];
  return positions.map((pos) => content.slice(0, pos).split("\n").length);
}

function main(argv) {
  let failed = false;
  for (const file of argv) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const line of findComments(file, text)) {
      console.error(`${file}:${line}: コメントは禁止されています`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2));
}
