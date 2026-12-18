import type { HistoryEntry, LegalMove, State } from "./engine.js";

export const HUMAN = 0;
export const CPU = 1;
export const LEVEL_NAMES = ["弱い", "普通", "強い"] as const;
export const FORM_TEXT = ["y = ±ax ± b", "y = ±(1/a)x ± b", "x = ±ay ± b"] as const;
export const COLORS = ["#2f6fb5", "#c4473f"] as const;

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

export function fmt(v: number): string {
  const rounded = Math.round(v * 100) / 100 || 0;
  return rounded.toFixed(2).replace(/\.?0+$/, "");
}

export function toPath(ring: [number, number][]): string {
  return ring.map(([x, y], k) => `${k === 0 ? "M" : "L"}${x} ${-y}`).join(" ") + " Z";
}

export function findMove(st: State, s: Selection): LegalMove | null {
  if (s.cards.length !== 2) return null;
  const [i, j] = s.cards;
  const va = st.hands[HUMAN][i].value;
  const vb = st.hands[HUMAN][j].value;
  return (
    st.legal.find(
      (m) => m.i === i && m.j === j && m.form === s.form && (va === 0 || m.sa === s.sa) && (vb === 0 || m.sb === s.sb),
    ) ?? null
  );
}

export function previewInfo(cardsCount: number, move: LegalMove | null): { text: string; cls: string } {
  if (cardsCount < 2) {
    return { text: "手札から2枚を選んでください（1枚目が a、2枚目が b）", cls: "info" };
  }
  if (move) {
    const gainText = move.gain > 0 ? `　獲得見込み +${fmt(move.gain)}` : "";
    return { text: `${move.label}${gainText}`, cls: "info ok" };
  }
  return { text: "この組み合わせでは引けません", cls: "info ng" };
}

export function turnLabel(st: State, busy: boolean): string {
  if (st.over) return "終局";
  if (st.current === HUMAN) return "あなたの手番";
  return busy ? "CPU が考えています…" : "CPU の手番";
}

export function resultSummary(st: State): { text: string; cls: string } {
  const w = st.winner;
  const msg = w === HUMAN ? "あなたの勝ち" : w === CPU ? "CPU の勝ち" : "引き分け";
  const kind = w === HUMAN ? "win" : w === CPU ? "lose" : "draw";
  return { text: `${msg}（${fmt(st.scores[0])} - ${fmt(st.scores[1])}）`, cls: `result ${kind}` };
}

export function historyLine(e: HistoryEntry): string {
  const who = e.player === HUMAN ? "あなた" : "CPU";
  if (e.type === "pass") return `${who}: パス`;
  const gain = e.gained > 0 ? ` +${fmt(e.gained)}` : "";
  return `${who}: ${e.label}（${e.cards.join(", ")}）${gain}`;
}

export function resolveFirst(value: string, rand: number): 0 | 1 {
  if (value === "me") return HUMAN;
  if (value === "cpu") return CPU;
  return rand < 0.5 ? HUMAN : CPU;
}
