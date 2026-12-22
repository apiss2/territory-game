import type { BoardState, HistoryEntry, LegalMove } from "./state.js";

export const HUMAN = 0;
export const CPU = 1;
export const BOARD_AREA = 400;
export const LEVEL_NAMES = ["弱い", "普通", "強い"] as const;
export const COLORS = ["#1f56a8", "#bd3618"] as const;

export interface Perspective {
  seat: 0 | 1;
  opponent: string;
}

export const CPU_MATCH: Perspective = { seat: HUMAN, opponent: "CPU" };

export function colorOf(owner: 0 | 1, view: Perspective): string {
  return COLORS[relativeSeat(owner, view)];
}

export function relativeSeat(owner: 0 | 1, view: Perspective): 0 | 1 {
  return owner === view.seat ? 0 : 1;
}

export function nameOf(owner: 0 | 1, view: Perspective): string {
  return owner === view.seat ? "あなた" : view.opponent;
}

function withParticle(name: string, particle: string): string {
  return /[A-Za-z]$/.test(name) ? `${name} ${particle}` : `${name}${particle}`;
}

export function scoresOf(st: BoardState, view: Perspective): [number, number] {
  return view.seat === 0 ? st.scores : [st.scores[1], st.scores[0]];
}

export interface Selection {
  cards: number[];
  form: 0 | 1 | 2;
  sa: 1 | -1;
  sb: 1 | -1;
}

export function freshSelection(): Selection {
  return { cards: [], form: 0, sa: 1, sb: 1 };
}

export function toggleCardSelection(cards: number[], idx: number): number[] {
  const next = [...cards];
  const at = next.indexOf(idx);
  if (at >= 0) next.splice(at, 1);
  else if (next.length < 2) next.push(idx);
  else next[1] = idx;
  return next;
}

export function toggleAxis(form: 0 | 1 | 2): 0 | 1 | 2 {
  return form === 2 ? 0 : 2;
}

export function toggleReciprocal(form: 0 | 1 | 2): 0 | 1 | 2 {
  return form === 1 ? 0 : 1;
}

export function sharesOf(st: BoardState, view: Perspective): [string, string] {
  const [mine, theirs] = scoresOf(st, view).map((v) => `${((v / BOARD_AREA) * 100).toFixed(2)}%`);
  return [mine, theirs];
}

export function fmt(v: number): string {
  const rounded = Math.round(v * 100) / 100 || 0;
  return rounded.toFixed(2).replace(/\.?0+$/, "");
}

export function toPath(ring: [number, number][]): string {
  return ring.map(([x, y], k) => `${k === 0 ? "M" : "L"}${x} ${-y}`).join(" ") + " Z";
}

export function findMove(st: BoardState, s: Selection, seat: 0 | 1): LegalMove | null {
  if (s.cards.length !== 2) return null;
  const [i, j] = s.cards;
  const va = st.hands[seat][i].value;
  const vb = st.hands[seat][j].value;
  return (
    st.legal.find(
      (m) => m.i === i && m.j === j && m.form === s.form && (va === 0 || m.sa === s.sa) && (vb === 0 || m.sb === s.sb),
    ) ?? null
  );
}

export function previewInfo(cardsCount: number, move: LegalMove | null): { text: string; cls: string } {
  if (cardsCount < 2) {
    return { text: "カードを2枚選択", cls: "info" };
  }
  if (move) {
    return { text: "", cls: "info ok" };
  }
  return { text: "引けません", cls: "info ng" };
}

export function turnLabel(st: BoardState, view: Perspective, thinking: boolean): string {
  if (st.over) return "終局";
  if (st.current !== view.seat && thinking) return `${withParticle(view.opponent, "が")}考えています…`;
  return `${withParticle(nameOf(st.current, view), "の")}手番`;
}

export function resultSummary(st: BoardState, view: Perspective): { text: string; cls: string } {
  const [mine, theirs] = scoresOf(st, view);
  const score = `（${fmt(mine)} - ${fmt(theirs)}）`;
  if (st.winner === view.seat) return { text: `あなたの勝ち${score}`, cls: "result win" };
  if (st.winner === -1) return { text: `引き分け${score}`, cls: "result draw" };
  return { text: `${withParticle(view.opponent, "の")}勝ち${score}`, cls: "result lose" };
}

export interface HistoryRow {
  who: string;
  label: string | null;
  cards: string;
  gain: string;
}

export function historyRow(e: HistoryEntry, view: Perspective): HistoryRow {
  const who = nameOf(e.player, view);
  if (e.type === "pass") return { who, label: null, cards: "", gain: "" };
  return { who, label: e.label, cards: e.cards.join(" "), gain: e.gained > 0 ? `+${fmt(e.gained)}` : "" };
}

export function resolveFirst(value: string, rand: number): 0 | 1 {
  if (value === "me") return HUMAN;
  if (value === "cpu") return CPU;
  return rand < 0.5 ? HUMAN : CPU;
}
