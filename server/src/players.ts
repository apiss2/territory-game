import { DIVISIONS, type Division, type Profile, type Registration, type Standing } from "../../web/src/protocol.js";
import { INITIAL_RATING, type Rating } from "./glicko2.js";
import type { MatchPlayer, MatchRecord } from "./match-state.js";

interface StandingRow extends Standing {
  id: string;
  division: Division;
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
  const id = crypto.randomUUID();
  const { rating, rd, volatility } = INITIAL_RATING;
  await db.batch([
    db
      .prepare("INSERT INTO players (id, token_hash, created_at) VALUES (?, ?, ?)")
      .bind(id, await hashToken(token), now),
    ...DIVISIONS.map((division) =>
      db
        .prepare(
          "INSERT INTO ratings (player_id, division, rating, rd, volatility, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(id, division, rating, rd, volatility, now),
    ),
  ]);
  const standing: Standing = { rating, rd, games: 0, wins: 0 };
  return { token, player: { plain: standing, assisted: standing } };
}

export async function findPlayerByToken(db: D1Database, token: string | null): Promise<Player | null> {
  if (token === null || !TOKEN_PATTERN.test(token)) return null;
  const { results } = await db
    .prepare(
      "SELECT id, division, rating, rd, games, wins FROM players JOIN ratings ON player_id = id WHERE token_hash = ?",
    )
    .bind(await hashToken(token))
    .all<StandingRow>();
  if (results.length === 0) return null;
  const standings = results.map(({ division, rating, rd, games, wins }) => [division, { rating, rd, games, wins }]);
  return { id: results[0].id, profile: Object.fromEntries(standings) as Profile };
}

export async function loadMatchPlayer(db: D1Database, id: string, division: Division): Promise<MatchPlayer> {
  const row = await db
    .prepare("SELECT rating, rd, volatility FROM ratings WHERE player_id = ? AND division = ?")
    .bind(id, division)
    .first<Rating>();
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
          "UPDATE ratings SET rating = ?, rd = ?, volatility = ?, games = games + 1, wins = wins + ?, updated_at = ? WHERE player_id = ? AND division = ?",
        )
        .bind(rating, rd, volatility, end.winner === seat ? 1 : 0, now, player.id, record.division);
    }),
  ]);
}
