export type Seat = 0 | 1;
export type Winner = Seat | -1;
export type Level = 0 | 1 | 2;
export type Form = 0 | 1 | 2;
export type Sign = 1 | -1;

export interface Card {
  rank: number;
  label: string;
  suit: string;
  value: number;
}

export interface Stroke {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
}

export interface Segment extends Stroke {
  owner: Seat;
  turn: number;
}

export interface Claim {
  owner: Seat;
  area: number;
  areaExact: string;
  turn: number;
  rings: [number, number][][];
}

export interface LegalMove extends Stroke {
  id: number;
  i: number;
  j: number;
  form: Form;
  sa: Sign;
  sb: Sign;
}

export interface ScoredMove extends LegalMove {
  gain: number;
}

export type HistoryEntry =
  { type: "play"; player: Seat; label: string; cards: string[]; gained: number } | { type: "pass"; player: Seat };

export interface PublicState {
  rules: { turns: number };
  turn: number;
  current: Seat;
  first: Seat;
  over: boolean;
  deckCount: number;
  segments: Segment[];
  claims: Claim[];
  scores: [number, number];
  scoresExact: [string, string];
  history: HistoryEntry[];
  winner: Winner | null;
}

export interface BoardState extends PublicState {
  hands: [Card[], Card[]];
  legal: LegalMove[];
}

export interface State extends BoardState {
  legal: ScoredMove[];
}

export interface PlayerView extends PublicState {
  viewer: Seat;
  hand: Card[];
  oppHandCount: number;
  legal: LegalMove[];
}
