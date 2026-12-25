import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInBrowser } from "./browser.mjs";
import { Player, findMatch, playTurns } from "./player.mjs";
import { assertLayout } from "../ui/layout-rules.mjs";
import { startServer } from "./servers.mjs";

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "out");
const GRACE_MS = 6_000;

function assertRatings(division, shown, before, after) {
  assert.ok(
    shown.startsWith(
      `${division === "assisted" ? "数弱モード" : "数強モード"}のレート ${Math.round(before[division].rating)} → ${Math.round(after[division].rating)}（`,
    ),
    shown,
  );
}

async function settledProfiles(players, division, games) {
  for (let k = 0; k < 50; k++) {
    const profiles = await Promise.all(players.map((p) => p.profile()));
    if (profiles.every((p) => p[division].games === games)) return profiles;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("レートが更新されません");
}

async function publicFiles() {
  const status = async (file) => (await fetch(`${server.url}${file}`)).status;
  for (const file of ["/", "/style.css", "/dist/main.js", "/dist/worker.js", "/pkg/tg_wasm.wasm"])
    assert.equal(await status(file), 200, file);
  for (const file of [
    "/unknown",
    "/.assetsignore",
    "/package.json",
    "/tsconfig.json",
    "/src/main.ts",
    "/tests/app.test.ts",
    "/node_modules/typescript/package.json",
  ])
    assert.equal(await status(file), 404, file);
}

async function fullGame(players) {
  await players[0].search("plain");
  await players[0].page.waitForSelector("#pvp-cancel:not([hidden])");
  await assertLayout(players[0].page, "対人戦の待機中");
  await players[1].search("plain");
  await Promise.all(players.map((p) => p.waitForMatch()));
  const before = await Promise.all(players.map((p) => p.profile()));
  const seats = (await Promise.all(players.map((p) => p.state()))).map((s) => s.seat);
  assert.deepEqual([...seats].sort(), [0, 1]);
  await playTurns(players, 8);
  await players[seats.indexOf(1)].page.screenshot({ path: path.join(outDir, "01-midgame.png") });
  await assertLayout(players[0].page, "対人戦の対局中");
  await playTurns(players, 8);
  const ends = await Promise.all(players.map((p) => p.waitForResult()));
  const { winner, turn } = await players[0].state();
  assert.equal(turn, 16);
  const after = await settledProfiles(players, "plain", 1);
  players.forEach((_, k) => {
    const expected = winner === -1 ? "Draw" : winner === seats[k] ? "Win!" : "Lose";
    assert.equal(ends[k].heading, expected);
    assert.equal(after[k].plain.wins, winner === seats[k] ? 1 : 0);
    assertRatings("plain", ends[k].ratings, before[k], after[k]);
  });
  await assertLayout(players[0].page, "対人戦の結果", "#result-overlay");
  await players[0].page.screenshot({ path: path.join(outDir, "02-result.png") });
  await players[0].page.click("#view-board");
  await assertLayout(players[0].page, "対人戦の終局後の盤面");
  await players[0].page.click("#show-result");
}

async function cancelSearch(players) {
  const { page } = players[0];
  await players[0].search("plain");
  await page.click("#pvp-cancel");
  await page.waitForSelector("#title");
  await players[0].search("plain");
  await page.click("#back-title");
  await page.waitForSelector("#title");
  await players[1].search("plain");
  await players[0].search("assisted");
  await page.waitForTimeout(1_000);
  for (const p of players) {
    assert.equal(await p.page.isVisible("#pvp-cancel"), true);
    await p.page.click("#pvp-cancel");
    await p.page.waitForSelector("#title");
  }
}

async function rematchAndLeave(players) {
  await findMatch(players, "assisted");
  await playTurns(players, 2);
  await players[0].page.click("#pvp-resign");
  await Promise.all(players.map((p) => p.waitForResult()));
  for (const p of players) await p.page.click("#rematch");
  await Promise.all(players.map((p) => p.waitForMatch()));
  assert.deepEqual(await Promise.all(players.map((p) => p.page.textContent("#division-name"))), [
    "数弱モード",
    "数弱モード",
  ]);
  assert.equal((await players[0].state()).turn, 0);
  await playTurns(players, 1);
  await players[0].page.click("#back-title");
  await players[0].page.waitForSelector("#title");
  const { heading, reason } = await players[1].waitForResult();
  assert.equal(heading, "Win!");
  assert.equal(reason, "相手が投了しました");
  await players[1].page.click("#result-title");
  await players[1].page.waitForSelector("#title");
}

async function reloadAndResign(players) {
  await findMatch(players, "assisted");
  const ratings = await Promise.all(players.map((p) => p.profile()));
  await playTurns(players, 3);
  const before = await players[0].state();
  await players[0].load();
  await players[1].page.waitForFunction(
    () => document.querySelector("#pvp-message").textContent === "相手の接続を待っています…",
  );
  await players[0].search("plain");
  await players[0].waitForMatch();
  assert.deepEqual(await players[0].state(), before);
  await players[1].page.waitForFunction(() => document.querySelector("#pvp-message").textContent === "対局中");
  await playTurns(players, 1);
  await players[1].page.click("#pvp-resign");
  const [win, lose] = await Promise.all(players.map((p) => p.waitForResult()));
  assert.equal(win.reason, "相手が投了しました");
  assert.equal(lose.reason, "投了しました");
  const after = await settledProfiles(players, "assisted", 1);
  assert.ok(
    after[0].assisted.rating > ratings[0].assisted.rating && after[1].assisted.rating < ratings[1].assisted.rating,
  );
  assert.deepEqual(
    after.map((p) => p.plain),
    ratings.map((p) => p.plain),
  );
  assertRatings("assisted", win.ratings, ratings[0], after[0]);
  assertRatings("assisted", lose.ratings, ratings[1], after[1]);
}

async function disconnect(players) {
  await findMatch(players, "plain");
  await playTurns(players, 2);
  await players[1].context.close();
  const { heading, reason } = await players[0].waitForResult();
  assert.equal(heading, "Win!");
  assert.equal(reason, "相手の接続が切れました");
}

const scenarios = { publicFiles, fullGame, cancelSearch, rematchAndLeave, reloadAndResign, disconnect };

fs.mkdirSync(outDir, { recursive: true });
const server = await startServer({ DISCONNECT_GRACE_MS: String(GRACE_MS) });
await runInBrowser(
  async (browser) => {
    for (const [name, scenario] of Object.entries(scenarios)) {
      const startedAt = Date.now();
      const players = await Promise.all(["A", "B"].map((id) => Player.open(browser, `${name} ${id}`, server.url)));
      await scenario(players);
      assert.deepEqual(
        players.flatMap((p) => p.errors),
        [],
      );
      console.log(`OK ${name} (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
    }
  },
  { cleanUp: server.stop, describeFailure: () => server.log.join("").slice(-4000) },
);
