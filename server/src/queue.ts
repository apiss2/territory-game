export interface Waiting {
  playerId: string;
  rating: number;
  joinedAt: number;
}

const ALLOWED_GAP = { base: 100, perSecond: 20 };

export function pairUp<T extends Waiting>(entries: T[], now: number): [T, T][] {
  const rest = [...entries].sort((a, b) => a.joinedAt - b.joinedAt);
  const pairs: [T, T][] = [];
  while (rest.length > 1) {
    const seeker = rest.shift()!;
    const gap = (e: T) => Math.abs(e.rating - seeker.rating);
    const nearest = rest.reduce((best, e) => (gap(e) < gap(best) ? e : best));
    const waitedMs = Math.max(0, now - seeker.joinedAt);
    if (gap(nearest) <= ALLOWED_GAP.base + (ALLOWED_GAP.perSecond * waitedMs) / 1000) {
      rest.splice(rest.indexOf(nearest), 1);
      pairs.push([seeker, nearest]);
    }
  }
  return pairs;
}
