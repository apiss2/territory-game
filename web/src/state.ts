export interface Card {
  rank: number;
  label: string;
  suit: string;
  value: number;
}

export interface Segment {
  owner: 0 | 1;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
  turn: number;
}

export interface Claim {
  owner: 0 | 1;
  area: number;
  areaExact: string;
  turn: number;
  rings: [number, number][][];
}

export interface LegalMove {
  id: number;
  i: number;
  j: number;
  form: 0 | 1 | 2;
  sa: 1 | -1;
  sb: 1 | -1;
  label: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ScoredMove extends LegalMove {
  gain: number;
}

export type HistoryEntry =
  { type: "play"; player: 0 | 1; label: string; cards: string[]; gained: number } | { type: "pass"; player: 0 | 1 };

export interface PublicState {
  rules: { turns: number };
  turn: number;
  current: 0 | 1;
  first: 0 | 1;
  over: boolean;
  deckCount: number;
  segments: Segment[];
  claims: Claim[];
  scores: [number, number];
  scoresExact: [string, string];
  history: HistoryEntry[];
  winner: 0 | 1 | -1 | null;
}

export interface BoardState extends PublicState {
  hands: [Card[], Card[]];
  legal: LegalMove[];
}

export interface State extends BoardState {
  legal: ScoredMove[];
}

export interface PlayerView extends PublicState {
  viewer: 0 | 1;
  hand: Card[];
  oppHandCount: number;
  legal: LegalMove[];
}
