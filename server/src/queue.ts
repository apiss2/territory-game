export interface Waiting {
  playerId: string;
  rating: number;
  joinedAt: number;
}

const BASE_WIDTH = 100;
const WIDTH_PER_SECOND = 20;

export function allowedGap(entry: Waiting, now: number): number {
  return BASE_WIDTH + (WIDTH_PER_SECOND * Math.max(0, now - entry.joinedAt)) / 1000;
}

export function pairUp<T extends Waiting>(entries: T[], now: number): [T, T][] {
  const rest = [...entries].sort((a, b) => a.joinedAt - b.joinedAt);
  const pairs: [T, T][] = [];
  while (rest.length > 1) {
    const seeker = rest.shift()!;
    const gap = (e: T) => Math.abs(e.rating - seeker.rating);
    const nearest = rest.reduce((best, e) => (gap(e) < gap(best) ? e : best));
    if (gap(nearest) <= allowedGap(seeker, now)) {
      rest.splice(rest.indexOf(nearest), 1);
      pairs.push([seeker, nearest]);
    }
  }
  return pairs;
}
