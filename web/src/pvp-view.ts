import { button, h } from "./dom.js";
import type { Division, EndReason, MatchStateMessage, RatingView } from "./protocol.js";
import type { PvpStatus } from "./pvp-client.js";
import type { BoardState } from "./state.js";
import { Perspective } from "./view-model.js";

interface PanelText {
  message: string;
  ratings?: string;
  alert?: boolean;
}

const CLOCK_INTERVAL_MS = 250;

const DIVISION_NAMES: Record<Division, string> = { plain: "補助輪なし", assisted: "補助輪あり" };

const REJECTIONS: Record<string, string> = {
  stale_turn: "局面が更新されました",
  not_your_turn: "あなたの手番ではありません",
  illegal_move: "その線は引けません",
  game_over: "対局は終了しています",
};

const END_TEXT: Record<EndReason, { won: string; lost: string }> = {
  score: { won: "対局終了", lost: "対局終了" },
  resign: { won: "相手が投了しました", lost: "投了しました" },
  timeout: { won: "相手の時間切れです", lost: "時間切れです" },
  disconnect: { won: "相手の接続が切れました", lost: "接続が切れました" },
  void: { won: "無効試合になりました", lost: "無効試合になりました" },
};

const EMPTY: BoardState = {
  rules: { turns: 16 },
  turn: 0,
  current: 1,
  first: 0,
  over: false,
  deckCount: 0,
  hands: [[], []],
  segments: [],
  claims: [],
  scores: [0, 0],
  scoresExact: ["0", "0"],
  legal: [],
  history: [],
  winner: null,
};

export function rejectionText(code: string): string {
  return REJECTIONS[code] ?? `操作を受け付けられませんでした: ${code}`;
}

export function matchOf(status: PvpStatus): MatchStateMessage | null {
  return "match" in status ? status.match : null;
}

export function perspectiveOf(match: MatchStateMessage | null): Perspective {
  return new Perspective(match?.seat ?? 0, "相手");
}

export function boardStateOf(match: MatchStateMessage | null): BoardState {
  if (!match) return EMPTY;
  const { view, seat, result } = match;
  return {
    ...view,
    hands: seat === 0 ? [view.hand, []] : [[], view.hand],
    legal: result ? [] : view.legal,
    over: result !== null,
    winner: result && result.winner,
  };
}

export function clockText(deadline: number, now: number): string {
  return `残り ${Math.ceil(Math.max(0, deadline - now) / 1000)} 秒`;
}

function rate({ rating }: RatingView): number {
  return Math.round(rating);
}

function changeText({ players, seat, division }: MatchStateMessage, ratings: [RatingView, RatingView]): string {
  const [before, after] = [rate(players[seat]), rate(ratings[seat])];
  const diff = `${after >= before ? "+" : ""}${after - before}`;
  return `${DIVISION_NAMES[division]}のレート ${before} → ${after}（${diff}）`;
}

export function panelText(status: PvpStatus): PanelText {
  switch (status.phase) {
    case "idle":
      return { message: "対戦相手を探して対局を始めます" };
    case "searching": {
      const { division, standing } = status;
      const ratings = `${DIVISION_NAMES[division]}${standing ? `のレート ${rate(standing)}` : ""}`;
      return { message: "対戦相手を探しています…", ratings };
    }
    case "playing": {
      const { players, seat, division, connected } = status.match;
      const ratings = `${DIVISION_NAMES[division]}　あなた ${rate(players[seat])}　相手 ${rate(players[1 - seat])}`;
      if (!status.online) return { message: "再接続しています…", ratings, alert: true };
      if (!connected[1 - seat]) return { message: "相手の接続を待っています…", ratings, alert: true };
      return { message: "対局中", ratings };
    }
    case "finished": {
      const { winner, reason, ratings } = status.match.result!;
      const { won, lost } = END_TEXT[reason];
      return { message: winner === status.match.seat ? won : lost, ratings: changeText(status.match, ratings) };
    }
    case "failed":
      return { message: status.message, alert: true };
  }
}

export class PvpPanel {
  private readonly message = h("span", { id: "pvp-message" });
  private readonly ratings = h("span", { id: "pvp-ratings" });
  private readonly clock = h("strong", { id: "clock", class: "clock" });
  private readonly cancel: HTMLButtonElement;
  private readonly resign: HTMLButtonElement;
  private timer: ReturnType<typeof setInterval> | undefined;
  readonly element: HTMLElement;

  constructor(onCancel: () => void, onResign: () => void) {
    this.cancel = button({ id: "pvp-cancel", click: onCancel }, "キャンセル");
    this.resign = button({ id: "pvp-resign", click: onResign }, "投了");
    const children = [this.message, this.ratings, this.clock, this.cancel, this.resign];
    this.element = h("div", { id: "pvp", class: "panel pvp", hidden: true }, ...children);
  }

  show(status: PvpStatus | null): void {
    clearInterval(this.timer);
    this.element.hidden = status === null;
    if (!status) return;
    const { message, ratings = "", alert } = panelText(status);
    this.message.textContent = message;
    this.message.className = alert ? "alert" : "";
    this.ratings.textContent = ratings;
    this.cancel.hidden = status.phase !== "searching";
    this.resign.hidden = !(status.phase === "playing" && status.online);
    this.clock.textContent = "";
    if (status.phase !== "playing") return;
    const tick = () => (this.clock.textContent = clockText(status.deadline, Date.now()));
    tick();
    this.timer = setInterval(tick, CLOCK_INTERVAL_MS);
  }
}
