import type { Division, EndReason, Seat } from "../../web/src/protocol.js";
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
  winner: Seat | -1;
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
  settled: boolean;
  cleanupAt: number | null;
}

const KEEP_AFTER_SETTLED_MS = 10 * 60_000;

export function openMatch(
  id: string,
  division: Division,
  players: [MatchPlayer, MatchPlayer],
  snapshot: string,
  now: number,
  limits: Limits,
): MatchRecord {
  const joinBy = now + limits.graceMs;
  return {
    id,
    division,
    players,
    snapshot,
    turnDeadline: now + limits.turnMs,
    absentUntil: [joinBy, joinBy],
    end: null,
    settled: false,
    cleanupAt: null,
  };
}

function withAbsence(record: MatchRecord, seat: Seat, until: number | null): MatchRecord {
  const absentUntil: MatchRecord["absentUntil"] = [...record.absentUntil];
  absentUntil[seat] = until;
  return { ...record, absentUntil };
}

export function markPresent(record: MatchRecord, seat: Seat): MatchRecord {
  return withAbsence(record, seat, null);
}

export function markAbsent(record: MatchRecord, seat: Seat, now: number, limits: Limits): MatchRecord {
  return withAbsence(record, seat, now + limits.graceMs);
}

export function advance(record: MatchRecord, snapshot: string, now: number, limits: Limits): MatchRecord {
  return { ...record, snapshot, turnDeadline: now + limits.turnMs };
}

export function finish(record: MatchRecord, outcome: Outcome): MatchRecord {
  const before: [Rating, Rating] = [record.players[0].rating, record.players[1].rating];
  const ratings = outcome.reason === "void" ? before : rateMatch(before, outcome.winner);
  return { ...record, end: { ...outcome, ratings } };
}

export function markSettled(record: MatchRecord, now: number): MatchRecord {
  return { ...record, settled: true, cleanupAt: now + KEEP_AFTER_SETTLED_MS };
}

export function opponentOf(seat: Seat): Seat {
  return seat === 0 ? 1 : 0;
}

export function expiredOutcome(record: MatchRecord, current: Seat, now: number): Outcome | null {
  const [a, b] = record.absentUntil.map((t) => t ?? Infinity);
  const absent = Math.min(a, b);
  if (Math.min(absent, record.turnDeadline) > now) return null;
  if (record.turnDeadline < absent) return { winner: opponentOf(current), reason: "timeout" };
  if (a === b) return { winner: -1, reason: "void" };
  return { winner: a < b ? 1 : 0, reason: "disconnect" };
}

export function nextWakeUp(record: MatchRecord, now: number): number {
  if (record.cleanupAt !== null) return record.cleanupAt;
  if (record.end) return now;
  return Math.min(record.turnDeadline, ...record.absentUntil.map((t) => t ?? Infinity));
}

export function seatOf(record: MatchRecord, playerId: string): Seat | null {
  const index = record.players.findIndex((p) => p.id === playerId);
  return index === -1 ? null : (index as Seat);
}
