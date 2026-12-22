CREATE TABLE players (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE ratings (
  player_id TEXT NOT NULL REFERENCES players (id),
  division TEXT NOT NULL CHECK (division IN ('plain', 'assisted')),
  rating REAL NOT NULL,
  rd REAL NOT NULL,
  volatility REAL NOT NULL,
  games INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, division)
);

CREATE TABLE settled_matches (
  match_id TEXT PRIMARY KEY,
  settled_at INTEGER NOT NULL
);
