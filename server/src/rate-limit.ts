export interface RateWindow {
  startedAt: number;
  count: number;
}

const WINDOW_MS = 10_000;
const MAX_MESSAGES = 20;

export function countMessage(window: RateWindow, now: number): RateWindow {
  return now - window.startedAt >= WINDOW_MS
    ? { startedAt: now, count: 1 }
    : { startedAt: window.startedAt, count: window.count + 1 };
}

export function exceedsLimit(window: RateWindow): boolean {
  return window.count > MAX_MESSAGES;
}
