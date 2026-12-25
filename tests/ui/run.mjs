import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInBrowser } from "../e2e/browser.mjs";
import { Player } from "../e2e/player.mjs";
import { startServer } from "../e2e/servers.mjs";

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "out");
const RESULTS = { 0: "Win!", 1: "Lose", [-1]: "Draw" };

const greedy = ({ legal }) => legal.reduce((a, b) => (b.gain > a.gain ? b : a));

async function playCpuGame(player) {
  const { page } = player;
  const shot = (name) => page.screenshot({ path: path.join(outDir, name) });
  await shot("00-title.png");
  await player.startCpuGame(1);
  await player.playCpuUntil(0, greedy);
  await shot("01-start.png");
  const mid = await player.playCpuUntil(6, greedy);
  await player.select(greedy(mid), mid.hands[0]);
  await shot("02-preview.png");
  await page.click("#play-btn");
  await player.playCpuUntil(8, greedy);
  await shot("03-midgame.png");
  const { turn, rules, scores, winner } = await player.playCpuUntil(mid.rules.turns, greedy);
  const { heading } = await player.waitForResult();
  await shot("04-final.png");
  assert.equal(turn, rules.turns);
  assert.equal(heading, RESULTS[winner]);
  await page.setViewportSize({ width: 420, height: 900 });
  await shot("05-narrow-result.png");
  await page.click("#view-board");
  await shot("06-narrow-board.png");
  await page.click("#show-result");
  await page.click("#rematch");
  await page.waitForFunction(() => window.__tgState?.turn === 0);
  assert.equal(await page.isVisible("#result-overlay"), false);
  await page.click("#back-title");
  await page.waitForSelector("#title");
  assert.equal(await page.isChecked("#first-me"), true);
  await shot("07-narrow-title.png");
  assert.deepEqual(player.errors, []);
  console.log(`OK スコア: ${scores.join(" - ")}, ${heading}`);
}

fs.mkdirSync(outDir, { recursive: true });
const server = await startServer();
await runInBrowser(async (browser) => playCpuGame(await Player.open(browser, "cpu", server.url)), {
  cleanUp: server.stop,
});
