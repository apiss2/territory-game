import type { PlayerView, Seat, Winner } from "./state.js";

export const SOCKET_PROTOCOL = "tg";
export const CLOSE_REPLACED = 4001;
export const DIVISIONS = ["plain", "assisted"] as const;

export type Division = (typeof DIVISIONS)[number];
export type EndReason = "score" | "resign" | "timeout" | "disconnect" | "void";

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
  winner: Winner;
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

export type ClientMessage = { type: "play"; turn: number; id: number } | { type: "resign" };
export type MatchServerMessage = MatchStateMessage | { type: "error"; code: string };
export type QueueServerMessage = { type: "matched"; matchId: string };
