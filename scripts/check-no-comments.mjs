import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../web/package.json"));
const ts = require("typescript");

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function scanTsLike(text) {
  const sf = ts.createSourceFile("file.ts", text, ts.ScriptTarget.Latest, true);
  const seen = new Set();
  const addRange = (r) => seen.add(r.pos);
  const check = (pos, end) => {
    ts.getLeadingCommentRanges(text, pos)?.forEach(addRange);
    ts.getTrailingCommentRanges(text, end)?.forEach(addRange);
  };
  const visit = (node) => {
    check(node.pos, node.end);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  check(0, text.length);
  return [...seen].sort((a, b) => a - b).map((pos) => lineOf(text, pos));
}

function scanRust(text) {
  const hits = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "/") {
      hits.push(lineOf(text, i));
      i += 2;
      while (i < n && text[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      hits.push(lineOf(text, i));
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (text[i] === "/" && text[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (text[i] === "*" && text[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      continue;
    }
    if (ch === "r" && (text[i + 1] === '"' || text[i + 1] === "#")) {
      let hashes = 0;
      let j = i + 1;
      while (text[j] === "#") {
        hashes++;
        j++;
      }
      if (text[j] === '"') {
        i = j + 1;
        const end = '"' + "#".repeat(hashes);
        const close = text.indexOf(end, i);
        i = close === -1 ? n : close + end.length;
        continue;
      }
    }
    if (ch === '"') {
      i++;
      while (i < n && text[i] !== '"') {
        if (text[i] === "\\") i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === "'") {
      if (text[i + 1] === "\\") {
        i += 2;
        while (i < n && text[i] !== "'") i++;
        i++;
        continue;
      }
      if (text[i + 2] === "'") {
        i += 3;
        continue;
      }
    }
    i++;
  }
  return hits;
}

function scanCss(text) {
  const hits = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "*") {
      hits.push(lineOf(text, i));
      const close = text.indexOf("*/", i + 2);
      i = close === -1 ? n : close + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      while (i < n && text[i] !== q) {
        if (text[i] === "\\") i++;
        i++;
      }
      i++;
      continue;
    }
    i++;
  }
  return hits;
}

function scanHtml(text) {
  const hits = [];
  let i = 0;
  while (i < text.length) {
    const idx = text.indexOf("<!--", i);
    if (idx === -1) break;
    hits.push(lineOf(text, idx));
    const close = text.indexOf("-->", idx + 4);
    i = close === -1 ? text.length : close + 3;
  }
  return hits;
}

function scanSh(text) {
  const hits = [];
  let i = 0;
  const n = text.length;
  if (text.startsWith("#!")) {
    const nl = text.indexOf("\n");
    i = nl === -1 ? n : nl + 1;
  }
  let quote = null;
  while (i < n) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      i++;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"') quote = null;
      i++;
      continue;
    }
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      i++;
      continue;
    }
    if (ch === "#") {
      const prev = i === 0 ? "\n" : text[i - 1];
      if (prev === "\n" || prev === " " || prev === "\t" || prev === ";") {
        hits.push(lineOf(text, i));
        while (i < n && text[i] !== "\n") i++;
        continue;
      }
    }
    i++;
  }
  return hits;
}

export function findComments(filePath, content) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".ts" || ext === ".tsx" || ext === ".js" || ext === ".mjs" || ext === ".cjs") {
    return scanTsLike(content);
  }
  if (ext === ".rs") return scanRust(content);
  if (ext === ".css") return scanCss(content);
  if (ext === ".html") return scanHtml(content);
  if (ext === ".sh") return scanSh(content);
  return [];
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
