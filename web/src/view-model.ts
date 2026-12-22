import type { BoardState, Form, HistoryEntry, LegalMove, Seat, Sign } from "./state.js";

export const HUMAN = 0;
export const CPU = 1;
export const LEVEL_NAMES = ["弱い", "普通", "強い"] as const;
export const COLORS = ["#1f56a8", "#b4321a"] as const;
const BOARD_AREA = 400;

function withParticle(name: string, particle: string): string {
  return /[A-Za-z]$/.test(name) ? `${name} ${particle}` : `${name}${particle}`;
}

export class Perspective {
  constructor(
    readonly seat: Seat,
    readonly opponent: string,
  ) {}

  relative(owner: Seat): Seat {
    return owner === this.seat ? 0 : 1;
  }

  color(owner: Seat): string {
    return COLORS[this.relative(owner)];
  }

  name(owner: Seat): string {
    return owner === this.seat ? "あなた" : this.opponent;
  }

  scores({ scores }: BoardState): [number, number] {
    return this.seat === 0 ? scores : [scores[1], scores[0]];
  }

  shares(st: BoardState): string[] {
    return this.scores(st).map((area) => `${((area / BOARD_AREA) * 100).toFixed(2)}%`);
  }

  turnLabel(st: BoardState, thinking: boolean): string {
    if (st.over) return "終局";
    if (st.current !== this.seat && thinking) return `${withParticle(this.opponent, "が")}考えています…`;
    return `${withParticle(this.name(st.current), "の")}手番`;
  }

  result(st: BoardState): { text: string; cls: string } {
    const score = `（${this.scores(st).map(fmt).join(" - ")}）`;
    if (st.winner === this.seat) return { text: `あなたの勝ち${score}`, cls: "result win" };
    if (st.winner === -1) return { text: `引き分け${score}`, cls: "result draw" };
    return { text: `${withParticle(this.opponent, "の")}勝ち${score}`, cls: "result lose" };
  }

  historyRow(e: HistoryEntry): { who: string; label: string | null; cards: string; gain: string } {
    const who = this.name(e.player);
    if (e.type === "pass") return { who, label: null, cards: "", gain: "" };
    return { who, label: e.label, cards: e.cards.join(" "), gain: e.gained > 0 ? `+${fmt(e.gained)}` : "" };
  }
}

export const CPU_MATCH = new Perspective(HUMAN, "CPU");

export class Selection {
  cards: number[] = [];
  form: Form = 0;
  sa: Sign = 1;
  sb: Sign = 1;

  toggleCard(idx: number): void {
    if (this.cards.includes(idx)) this.cards = this.cards.filter((k) => k !== idx);
    else this.cards = [...this.cards.slice(0, 1), idx];
  }

  toggleForm(form: Form): void {
    this.form = this.form === form ? 0 : form;
  }

  findMove(st: BoardState, seat: Seat): LegalMove | null {
    const [i, j] = this.cards;
    const matches = (card: number, sign: Sign, chosen: Sign) => st.hands[seat][card].value === 0 || sign === chosen;
    const move = st.legal.find(
      (m) => m.i === i && m.j === j && m.form === this.form && matches(i, m.sa, this.sa) && matches(j, m.sb, this.sb),
    );
    return move ?? null;
  }

  preview(move: LegalMove | null): { text: string; cls: string } {
    if (this.cards.length < 2) return { text: "カードを2枚選択", cls: "info" };
    return move ? { text: "", cls: "info ok" } : { text: "引けません", cls: "info ng" };
  }
}

export function fmt(v: number): string {
  const rounded = Math.round(v * 100) / 100 || 0;
  return rounded.toFixed(2).replace(/\.?0+$/, "");
}

export function firstSeat(choice: string, rand: number): Seat {
  if (choice === "me") return HUMAN;
  if (choice === "cpu") return CPU;
  return rand < 0.5 ? HUMAN : CPU;
}
