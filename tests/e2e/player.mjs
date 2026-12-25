import assert from "node:assert/strict";

const WAIT = { timeout: 20_000 };

export class Player {
  constructor(name, context, page, urls) {
    this.name = name;
    this.context = context;
    this.page = page;
    this.urls = urls;
    this.errors = [];
    page.on("pageerror", (e) => this.errors.push(`${name}: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") this.errors.push(`${name}: ${m.text()}`);
    });
    page.on("dialog", (d) => void d.accept());
  }

  static async open(browser, name, urls, initScript = () => {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript(initScript);
    const player = new Player(name, context, await context.newPage(), urls);
    await player.load();
    return player;
  }

  async load() {
    await this.page.goto(this.urls.webUrl);
    await this.page.waitForFunction(() => document.querySelector("#title:not([hidden])"), null, WAIT);
  }

  async startCpuGame(level) {
    await this.page.check("#mode-cpu");
    await this.page.check("#first-me");
    await this.page.check(`#level-${level}`);
    await this.page.click("#start");
  }

  async playCpuUntil(turn, pick) {
    while (true) {
      await this.page.waitForFunction(
        () => window.__tgState?.over || document.querySelector("#hand .card:not(:disabled)"),
        null,
        WAIT,
      );
      const st = await this.state();
      if (st.over || st.turn >= turn) return st;
      await this.play(pick(st), st.hands[0]);
      await this.waitForTurn(st.turn + 1);
    }
  }

  async search(division) {
    await this.page.check("#mode-pvp");
    await this.page.check(`#division-${division}`);
    await this.page.click("#start");
  }

  waitForMatch() {
    return this.page.waitForSelector("#pvp-resign:not([hidden])", WAIT);
  }

  state() {
    return this.page.evaluate(() => ({ ...window.__tgState, seat: window.__tgSeat }));
  }

  waitForTurn(turn) {
    return this.page.waitForFunction((t) => window.__tgState.over || window.__tgState.turn >= t, turn, WAIT);
  }

  async waitForResult() {
    await this.page.waitForSelector("#result-overlay:not([hidden])", WAIT);
    return {
      heading: await this.page.textContent("#result-heading"),
      reason: await this.page.textContent("#result-reason"),
      ratings: await this.page.textContent("#result-ratings"),
    };
  }

  async select(move, hand) {
    const { page } = this;
    await page.click(`#hand .card[data-idx="${move.i}"]`);
    await page.click(`#hand .card[data-idx="${move.j}"]`);
    if (move.form === 1) await page.click("#recip-toggle");
    if (move.form === 2) await page.click("#axis-toggle");
    for (const [key, card] of [
      ["sa", hand[move.i]],
      ["sb", hand[move.j]],
    ]) {
      const current = Number(await page.getAttribute(`#${key}-toggle`, "data-sign"));
      if (card.value !== 0 && current !== move[key]) await page.click(`#${key}-toggle`);
    }
  }

  async play(move, hand) {
    await this.select(move, hand);
    await this.page.click("#play-btn");
  }

  async profile() {
    const token = await this.page.evaluate(() => localStorage.getItem("tg.token"));
    const res = await fetch(`${this.urls.apiUrl}/api/me`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    return res.json();
  }
}

export const anyMove = ({ legal, turn }) => legal[(turn * 37) % legal.length];

export async function findMatch(players, division) {
  for (const p of players) await p.search(division);
  await Promise.all(players.map((p) => p.waitForMatch()));
}

export async function playTurns(players, count) {
  for (let k = 0; k < count; k++) {
    const states = await Promise.all(players.map((p) => p.state()));
    if (states[0].over) return;
    const { turn, current } = states[0];
    const mover = states.findIndex((s) => s.seat === current);
    const waiter = states[1 - mover];
    assert.equal(waiter.legal.length, 0);
    assert.equal(waiter.hands[current].length, 0);
    await players[mover].play(anyMove(states[mover]), states[mover].hands[current]);
    await Promise.all(players.map((p) => p.waitForTurn(turn + 1)));
  }
}
