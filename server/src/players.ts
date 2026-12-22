import type { Profile, Registration } from "../../web/src/protocol.js";
import { INITIAL_RATING, type Rating } from "./glicko2.js";
import type { MatchPlayer, MatchRecord } from "./match-state.js";

interface PlayerRow extends Rating {
  id: string;
  games: number;
  wins: number;
}

export interface Player {
  id: string;
  profile: Profile;
}

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashToken(token: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
}

export async function registerPlayer(db: D1Database, now: number): Promise<Registration> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const { rating, rd, volatility } = INITIAL_RATING;
  await db
    .prepare("INSERT INTO players (id, token_hash, rating, rd, volatility, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), await hashToken(token), rating, rd, volatility, now)
    .run();
  return { token, player: { rating, rd, games: 0, wins: 0 } };
}

export async function findPlayerByToken(db: D1Database, token: string | null): Promise<Player | null> {
  if (token === null || !TOKEN_PATTERN.test(token)) return null;
  const row = await db
    .prepare("SELECT id, rating, rd, volatility, games, wins FROM players WHERE token_hash = ?")
    .bind(await hashToken(token))
    .first<PlayerRow>();
  if (!row) return null;
  const { id, rating, rd, games, wins } = row;
  return { id, profile: { rating, rd, games, wins } };
}

export async function loadMatchPlayer(db: D1Database, id: string): Promise<MatchPlayer> {
  const row = await db.prepare("SELECT rating, rd, volatility FROM players WHERE id = ?").bind(id).first<Rating>();
  if (!row) throw new Error("unknown player");
  return { id, rating: row };
}

export async function settleMatch(db: D1Database, record: MatchRecord, now: number): Promise<void> {
  const { end } = record;
  if (!end || end.reason === "void") return;
  const settled = await db.prepare("SELECT 1 FROM settled_matches WHERE match_id = ?").bind(record.id).first();
  if (settled) return;
  await db.batch([
    db.prepare("INSERT INTO settled_matches (match_id, settled_at) VALUES (?, ?)").bind(record.id, now),
    ...record.players.map((player, seat) => {
      const { rating, rd, volatility } = end.ratings[seat];
      return db
        .prepare(
          "UPDATE players SET rating = ?, rd = ?, volatility = ?, games = games + 1, wins = wins + ?, updated_at = ? WHERE id = ?",
        )
        .bind(rating, rd, volatility, end.winner === seat ? 1 : 0, now, player.id);
    }),
  ]);
}
