import type { PvpStatus } from "./pvp-client.js";
import type { Division, EndReason, MatchStateMessage, RatingView } from "./protocol.js";
import type { BoardState } from "./state.js";
import type { Perspective } from "./view-model.js";

export interface PvpPanel {
  message: string;
  ratings: string;
  canCancel: boolean;
  canResign: boolean;
  alert: boolean;
}

const DIVISION_NAMES: Record<Division, string> = { plain: "補助輪なし", assisted: "補助輪あり" };

const REJECTIONS: Record<string, string> = {
  stale_turn: "局面が更新されました",
  not_your_turn: "あなたの手番ではありません",
  illegal_move: "その線は引けません",
  game_over: "対局は終了しています",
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
  return { seat: match?.seat ?? 0, opponent: "相手" };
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

function rate({ rating }: RatingView): string {
  return String(Math.round(rating));
}

function pairText(match: MatchStateMessage): string {
  const { players, seat } = match;
  return `${DIVISION_NAMES[match.division]} ・ あなた ${rate(players[seat])} ・ 相手 ${rate(players[1 - seat])}`;
}

function changeText(match: MatchStateMessage, ratings: [RatingView, RatingView]): string {
  const before = Math.round(match.players[match.seat].rating);
  const after = Math.round(ratings[match.seat].rating);
  const diff = after - before;
  return `${DIVISION_NAMES[match.division]}のレート ${before} → ${after}（${diff >= 0 ? "+" : ""}${diff}）`;
}

function endText(reason: EndReason, won: boolean): string {
  switch (reason) {
    case "score":
      return "対局終了";
    case "resign":
      return won ? "相手が投了しました" : "投了しました";
    case "timeout":
      return won ? "相手の時間切れです" : "時間切れです";
    case "disconnect":
      return won ? "相手の接続が切れました" : "接続が切れました";
    case "void":
      return "無効試合になりました";
  }
}

function playingText(match: MatchStateMessage, online: boolean): string {
  if (!online) return "再接続しています…";
  return match.connected[1 - match.seat] ? "対局中" : "相手の接続を待っています…";
}

const QUIET = { ratings: "", canCancel: false, canResign: false, alert: false };

export function pvpPanel(status: PvpStatus): PvpPanel {
  switch (status.phase) {
    case "idle":
      return { ...QUIET, message: "対戦相手を探して対局を始めます" };
    case "searching":
      return {
        ...QUIET,
        message: "対戦相手を探しています…",
        ratings: `${DIVISION_NAMES[status.division]}${status.standing ? `のレート ${rate(status.standing)}` : ""}`,
        canCancel: true,
      };
    case "playing": {
      const message = playingText(status.match, status.online);
      return {
        message,
        ratings: pairText(status.match),
        canCancel: false,
        canResign: status.online,
        alert: message !== "対局中",
      };
    }
    case "finished": {
      const result = status.match.result!;
      return {
        ...QUIET,
        message: endText(result.reason, result.winner === status.match.seat),
        ratings: changeText(status.match, result.ratings),
      };
    }
    case "failed":
      return { ...QUIET, message: status.message, alert: true };
  }
}
