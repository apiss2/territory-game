import type { Division, EndReason } from "../../web/src/protocol.js";
import type { Seat, Winner } from "../../web/src/state.js";
import { rateMatch, type Rating } from "./glicko2.js";

export interface MatchPlayer {
  id: string;
  rating: Rating;
}

export interface Limits {
  turnMs: number;
  graceMs: number;
}

export interface Outcome {
  winner: Winner;
  reason: EndReason;
}

export interface MatchEnd extends Outcome {
  ratings: [Rating, Rating];
}

export interface MatchRecord {
  id: string;
  division: Division;
  players: [MatchPlayer, MatchPlayer];
  snapshot: string;
  turnDeadline: number;
  absentUntil: [number | null, number | null];
  end: MatchEnd | null;
  cleanupAt: number | null;
}

const KEEP_AFTER_SETTLED_MS = 10 * 60_000;

export class Match {
  constructor(
    readonly record: MatchRecord,
    private readonly limits: Limits,
  ) {}

  static open(game: Pick<MatchRecord, "id" | "division" | "players" | "snapshot">, now: number, limits: Limits): Match {
    const joinBy = now + limits.graceMs;
    const turnDeadline = now + limits.turnMs;
    return new Match({ ...game, turnDeadline, absentUntil: [joinBy, joinBy], end: null, cleanupAt: null }, limits);
  }

  private with(patch: Partial<MatchRecord>): Match {
    return new Match({ ...this.record, ...patch }, this.limits);
  }

  private withAbsence(seat: Seat, until: number | null): Match {
    const [a, b] = this.record.absentUntil;
    return this.with({ absentUntil: seat === 0 ? [until, b] : [a, until] });
  }

  markPresent(seat: Seat): Match {
    return this.withAbsence(seat, null);
  }

  markAbsent(seat: Seat, now: number): Match {
    return this.withAbsence(seat, now + this.limits.graceMs);
  }

  advance(snapshot: string, now: number): Match {
    return this.with({ snapshot, turnDeadline: now + this.limits.turnMs });
  }

  finish(outcome: Outcome): Match {
    const [a, b] = this.record.players;
    const before: [Rating, Rating] = [a.rating, b.rating];
    const ratings = outcome.reason === "void" ? before : rateMatch(before, outcome.winner);
    return this.with({ end: { ...outcome, ratings } });
  }

  settle(now: number): Match {
    return this.with({ cleanupAt: now + KEEP_AFTER_SETTLED_MS });
  }

  get settled(): boolean {
    return this.record.cleanupAt !== null;
  }

  get nextDeadline(): number {
    const { turnDeadline, absentUntil } = this.record;
    return Math.min(turnDeadline, ...absentUntil.map((t) => t ?? Infinity));
  }

  nextWakeUp(now: number): number {
    return this.record.cleanupAt ?? (this.record.end ? now : this.nextDeadline);
  }

  expiredOutcome(current: Seat, now: number): Outcome | null {
    if (this.nextDeadline > now) return null;
    const [a, b] = this.record.absentUntil.map((t) => t ?? Infinity);
    if (this.record.turnDeadline < Math.min(a, b)) return { winner: opponentOf(current), reason: "timeout" };
    if (a === b) return { winner: -1, reason: "void" };
    return { winner: a < b ? 1 : 0, reason: "disconnect" };
  }

  seatOf(playerId: string | null): Seat | null {
    const [a, b] = this.record.players;
    return playerId === a.id ? 0 : playerId === b.id ? 1 : null;
  }
}

export function opponentOf(seat: Seat): Seat {
  return seat === 0 ? 1 : 0;
}
