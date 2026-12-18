// UI テストハーネス: ネイティブ CLI ブリッジを Playwright 経由で WASM の代わりに差し込み、終局まで操作する。
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("/opt/npm-tools/node_modules/playwright");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const webDir = path.join(root, "web");
const outDir = path.join(root, "tests/ui/out");
fs.mkdirSync(outDir, { recursive: true });

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".map": "application/json", ".wasm": "application/wasm" };

// 静的配信（ポートは OS に割り当てさせる）
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.join(webDir, p === "/" ? "index.html" : p);
  if (!file.startsWith(webDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

// ブリッジ: 1 行送って 1 行受け取る。要求はキューで直列化する
const child = spawn(path.join(root, "target/release/tg"), ["bridge"], { stdio: ["pipe", "pipe", "inherit"] });
let buf = "";
const waiters = [];
child.stdout.on("data", (d) => {
  buf += d.toString();
  let k;
  while ((k = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, k);
    buf = buf.slice(k + 1);
    waiters.shift()?.(line);
  }
});
let chain = Promise.resolve();
const bridge = (cmd) => {
  const p = chain.then(
    () => new Promise((resolve) => { waiters.push(resolve); child.stdin.write(cmd + "\n"); }),
  );
  chain = p.catch(() => {});
  return p;
};

const errors = [];
const browser = await chromium.launch();
let exitCode = 0;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.exposeFunction("__tgBridge", (cmd) => bridge(cmd));
  await page.goto(`http://127.0.0.1:${port}/index.html?engine=bridge`);

  // 先攻あなた・CPU 普通で新規ゲーム
  await page.selectOption("#level", "1");
  await page.selectOption("#first", "me");
  await page.click("#new-game");
  await page.waitForFunction(() => window.__tgState && window.__tgState.turn === 0 && !window.__tgState.over);
  const shot = (name) => page.screenshot({ path: path.join(outDir, name) });
  await shot("01-start.png");

  let moves = 0;
  let midShot = false;
  while (true) {
    const st = await page.evaluate(() => window.__tgState);
    if (st.over) break;
    if (st.current !== 0) {
      await page.waitForFunction(() => window.__tgState.over || window.__tgState.current === 0, null, { timeout: 15000 });
      continue;
    }
    if (st.legal.length === 0) throw new Error("人間の手番なのに合法手がありません");
    const m = st.legal.reduce((a, b) => (b.gain > a.gain ? b : a));
    const hand = st.hands[0];

    // 手札クリック: i が a、j が b
    await page.click(`#hand .card[data-idx="${m.i}"]`);
    await page.click(`#hand .card[data-idx="${m.j}"]`);
    await page.check(`input[name=form][value="${m.form}"]`);
    for (const [key, sign, card] of [["sa", m.sa, hand[m.i]], ["sb", m.sb, hand[m.j]]]) {
      if (card.value === 0) continue; // 値 0 のカードは符号を無視する
      const cur = await page.getAttribute(`#${key}-toggle`, "data-sign");
      if (Number(cur) !== sign) await page.click(`#${key}-toggle`);
    }
    if (st.opening) await page.click(`button.quad[data-quad="${m.quadrant}"]`);

    const info = await page.textContent("#preview-info");
    if (!info.includes(m.label)) throw new Error(`プレビュー表示が想定と違います: "${info}" (期待 ${m.label})`);
    if (m.gain > 0 && !info.includes("獲得見込み")) throw new Error(`獲得見込みが表示されません: ${info}`);
    if (await page.isDisabled("#play-btn")) throw new Error("「この線を引く」が無効のままです");

    // 数手後にスクリーンショット（プレビュー表示中）
    if (moves === 3 && !midShot) { await shot("02-preview.png"); midShot = true; }

    const turn0 = st.turn;
    await page.click("#play-btn");
    await page.waitForFunction((t) => window.__tgState.turn > t || window.__tgState.over, turn0);
    moves++;
    if (moves === 4) {
      await page.waitForFunction(() => window.__tgState.over || window.__tgState.current === 0, null, { timeout: 15000 });
      await shot("03-midgame.png");
    }
  }

  const fin = await page.evaluate(() => window.__tgState);
  const resultText = (await page.textContent("#result")).trim();
  await shot("04-final.png");
  console.log(`自分の着手数: ${moves}, 終了ターン: ${fin.turn}, スコア: ${fin.scores.join(" - ")}, winner=${fin.winner}`);
  console.log(`勝敗表示: ${resultText}`);
  if (!/あなたの勝ち|CPU の勝ち|引き分け/.test(resultText)) throw new Error("勝敗表示がありません");
  const expected = fin.winner === 0 ? "あなたの勝ち" : fin.winner === 1 ? "CPU の勝ち" : "引き分け";
  if (!resultText.includes(expected)) throw new Error(`勝敗表示が winner と不一致: ${resultText}`);

  // 狭い画面のレイアウトも撮影しておく
  await page.setViewportSize({ width: 420, height: 900 });
  await shot("05-narrow.png");

  if (errors.length) throw new Error("ブラウザエラー:\n" + errors.join("\n"));
  console.log("OK");
} catch (e) {
  console.error("FAIL:", e);
  if (errors.length) console.error(errors.join("\n"));
  exitCode = 1;
} finally {
  await browser.close();
  child.kill();
  server.close();
}
process.exit(exitCode);
