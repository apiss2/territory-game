import assert from "node:assert/strict";
import { runInBrowser } from "../e2e/browser.mjs";
import { Player, anyMove } from "../e2e/player.mjs";
import { startServer } from "../e2e/servers.mjs";
import { assertLayout, layoutIssues } from "./layout-rules.mjs";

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

function fixRandomness() {
  crypto.getRandomValues = (buffer) => buffer.fill(424242n);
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

async function checkTitle(page) {
  await assertLayout(page, "タイトル画面");
  await assertDetects(page, "押しにくい", ".option { min-height: 0; }");
  await page.check("#mode-pvp");
  await assertLayout(page, "対人戦を選んだタイトル画面");
}

async function checkResult(page) {
  await assertLayout(page, "結果", "#result-overlay");
  await assertDetects(page, "はみ出し", ".result-actions { width: 130%; }", "#result-overlay");
  await assertDetects(page, "押しにくい", ".result-actions button { height: 34px; }", "#result-overlay");
  await page.click("#view-board");
}

async function run(player) {
  const { page } = player;
  await checkTitle(page);
  await player.startCpuGame(0);
  await player.playCpuUntil(0, anyMove);
  await assertLayout(page, "開始直後");
  const mid = await player.playCpuUntil(10, anyMove);
  const move = mid.legal.find((m) => m.form === 1);
  await player.select(move, mid.hands[0]);
  await assertLayout(page, "カード選択中");
  for (const [rule, css] of BREAKAGES) await assertDetects(page, rule, css);
  await page.click("#play-btn");
  await player.playCpuUntil(mid.rules.turns, anyMove);
  await player.waitForResult();
  await checkResult(page);
  await assertLayout(page, "終局後の盤面");
  await assertDetects(page, "無効なボタンの見分けがつかない", "button:disabled { background: var(--sheet); }");
  assert.deepEqual(player.errors, []);
}

const server = await startServer();
await runInBrowser(
  async (browser) => {
    await run(await Player.open(browser, "layout", server.url, fixRandomness));
    console.log("OK layout");
  },
  { cleanUp: server.stop },
);
