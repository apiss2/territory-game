import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Player } from "../e2e/player.mjs";
import { freePort, startWeb } from "../e2e/servers.mjs";
import { assertLayout, layoutIssues } from "./layout-rules.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../server/package.json"))("playwright");
const BROWSER_CLOSE_LIMIT_MS = 3_000;
const SEED = 424242;

const BREAKAGES = [
  ["横スクロール", ".cards { width: 130vw; }"],
  ["はみ出し", ".history-panel { height: 60px; min-height: 0; flex: none; } .history { flex: none; height: 240px; }"],
  ["折り返し", "#turn { width: 40px; }"],
  ["コントラスト不足", "#turn { color: var(--rule); }"],
  ["文字が小さい", ".tick { font-size: 0.4px; }"],
  ["文字の重なり", "#turn { margin-right: -60px; }"],
  ["盤の文字が切れる", ".axis-label { transform: translate(1px, 0); }"],
  ["盤の文字が線と重なる", ".tick { transform: translate(0.8px, -0.8px); }"],
  ["カードが大きすぎる", ".cards { grid-template-columns: repeat(3, 1fr); }"],
  ["行の右に隙間がある", ".info:empty { display: block; }"],
];

function fixRandomness(seed) {
  crypto.getRandomValues = (buffer) => buffer.fill(BigInt(seed));
}

async function assertDetects(page, rule, css, scope) {
  const style = await page.addStyleTag({ content: css });
  const issues = await layoutIssues(page, scope);
  await style.evaluate((el) => el.remove());
  assert.ok(
    issues.some((issue) => issue.includes(` ${rule}: `)),
    `「${rule}」を検出できません: ${issues.join("\n")}`,
  );
}

async function playUntil(player, turn) {
  while (true) {
    await player.page.waitForFunction(
      () => window.__tgState.over || document.querySelector("#hand .card:not(:disabled)"),
    );
    const st = await player.state();
    if (st.over || st.turn >= turn) return st;
    await player.play(st.legal[(st.turn * 37) % st.legal.length], st.hands[0]);
    await player.waitForTurn(st.turn + 1);
  }
}

async function checkSettings(page) {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("#settings-toggle");
  await assertLayout(page, "設定を開いた画面", "#settings");
  await assertDetects(page, "設定の項目名が左にない", ".settings .check { flex-direction: row; }", "#settings");
  await page.click("#settings-toggle");
  await page.setViewportSize(viewport);
}

async function run(player) {
  const { page } = player;
  await page.selectOption("#first", "me");
  await page.selectOption("#level", "0");
  await page.click("#new-game");
  await playUntil(player, 0);
  await assertLayout(page, "開始直後");
  await checkSettings(page);
  const mid = await playUntil(player, 10);
  const move = mid.legal.find((m) => m.form === 1);
  await player.select(move, mid.hands[0]);
  await assertLayout(page, "カード選択中");
  for (const [rule, css] of BREAKAGES) await assertDetects(page, rule, css);
  await page.click("#play-btn");
  await playUntil(player, mid.rules.turns);
  await assertLayout(page, "終局");
  await assertDetects(page, "無効なボタンの見分けがつかない", "button:disabled { background: var(--sheet); }");
  assert.deepEqual(player.errors, []);
}

const port = await freePort();
const stopWeb = await startWeb(port, "http://127.0.0.1:1");
const browser = await chromium.launch();
let failed = false;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript(fixRandomness, SEED);
  const player = new Player("layout", context, await context.newPage(), { webUrl: `http://127.0.0.1:${port}` });
  await player.load();
  await run(player);
  console.log("OK layout");
} catch (e) {
  failed = true;
  console.error("FAIL", e);
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, BROWSER_CLOSE_LIMIT_MS))]);
  stopWeb();
}
process.exit(failed ? 1 : 0);
