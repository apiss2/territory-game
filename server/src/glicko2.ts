export interface Rating {
  rating: number;
  rd: number;
  volatility: number;
}

export type Score = 0 | 0.5 | 1;

export const INITIAL_RATING: Rating = { rating: 1500, rd: 350, volatility: 0.06 };

const SCALE = 173.7178;
const BASE_RATING = 1500;
const MAX_RD = 350;
const TAU = 0.5;
const EPSILON = 0.000001;

export interface GameResult {
  opponent: Rating;
  score: Score;
}

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function solveVolatility(delta: number, phi: number, v: number, sigma: number): number {
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    const d = phi * phi + v + ex;
    return (ex * (delta * delta - d)) / (2 * d * d) - (x - a) / (TAU * TAU);
  };
  let lower = a;
  const excess = delta * delta - phi * phi - v;
  let upper = excess > 0 ? Math.log(excess) : a - TAU;
  let fLower = f(lower);
  let fUpper = f(upper);
  while (Math.abs(upper - lower) > EPSILON) {
    const next = lower + ((lower - upper) * fLower) / (fUpper - fLower);
    const fNext = f(next);
    if (fNext * fUpper <= 0) {
      lower = upper;
      fLower = fUpper;
    } else {
      fLower /= 2;
    }
    upper = next;
    fUpper = fNext;
  }
  return Math.exp(lower / 2);
}

export function updateRating(player: Rating, results: GameResult[]): Rating {
  const mu = (player.rating - BASE_RATING) / SCALE;
  const phi = player.rd / SCALE;
  let information = 0;
  let surprise = 0;
  for (const { opponent, score } of results) {
    const weight = g(opponent.rd / SCALE);
    const expected = 1 / (1 + Math.exp(-weight * (mu - (opponent.rating - BASE_RATING) / SCALE)));
    information += weight * weight * expected * (1 - expected);
    surprise += weight * (score - expected);
  }
  if (results.length === 0) {
    const rd = SCALE * Math.sqrt(phi * phi + player.volatility * player.volatility);
    return { ...player, rd: Math.min(rd, MAX_RD) };
  }
  const v = 1 / information;
  const volatility = solveVolatility(v * surprise, phi, v, player.volatility);
  const phiStar = Math.sqrt(phi * phi + volatility * volatility);
  const nextPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + information);
  return {
    rating: BASE_RATING + SCALE * (mu + nextPhi * nextPhi * surprise),
    rd: Math.min(SCALE * nextPhi, MAX_RD),
    volatility,
  };
}

export function rateMatch(players: [Rating, Rating], winner: 0 | 1 | -1): [Rating, Rating] {
  const score = (seat: 0 | 1): Score => (winner === -1 ? 0.5 : winner === seat ? 1 : 0);
  return [
    updateRating(players[0], [{ opponent: players[1], score: score(0) }]),
    updateRating(players[1], [{ opponent: players[0], score: score(1) }]),
  ];
}
