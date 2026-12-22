import type { PlayerView } from "./state.js";

export type Seat = 0 | 1;

export type EndReason = "score" | "resign" | "timeout" | "disconnect" | "void";

export type Division = "plain" | "assisted";

export const DIVISIONS: readonly Division[] = ["plain", "assisted"];

export interface RatingView {
  rating: number;
  rd: number;
}

export interface Standing extends RatingView {
  games: number;
  wins: number;
}

export type Profile = Record<Division, Standing>;

export interface Registration {
  token: string;
  player: Profile;
}

export interface MatchResult {
  winner: Seat | -1;
  reason: EndReason;
  ratings: [RatingView, RatingView];
}

export interface MatchStateMessage {
  type: "state";
  view: PlayerView;
  seat: Seat;
  division: Division;
  players: [RatingView, RatingView];
  connected: [boolean, boolean];
  remainingMs: number;
  result: MatchResult | null;
}

export interface ErrorMessage {
  type: "error";
  code: string;
}

export interface MatchedMessage {
  type: "matched";
  matchId: string;
}

export type ClientMessage = { type: "play"; turn: number; id: number } | { type: "resign" };

export type MatchServerMessage = MatchStateMessage | ErrorMessage;

export type QueueServerMessage = MatchedMessage;

export const SOCKET_PROTOCOL = "tg";

export const CLOSE_REPLACED = 4001;
