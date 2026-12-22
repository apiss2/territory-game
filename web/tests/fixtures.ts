import { vi } from "vitest";
import type { PvpClient, PvpEvent } from "../src/pvp-client.js";
import type { Division, MatchStateMessage } from "../src/protocol.js";
import type { LegalMove } from "../src/state.js";

export function idlePvp() {
  const listeners = new Set<(e: PvpEvent) => void>();
  return {
    subscribe: vi.fn((l: (e: PvpEvent) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    }),
    search: vi.fn(async (_division: Division) => {}),
    leave: vi.fn(),
    play: vi.fn(),
    resign: vi.fn(),
    emit: (e: PvpEvent) => listeners.forEach((l) => l(e)),
  } satisfies PvpClient & { emit: (e: PvpEvent) => void };
}

const MOVE: LegalMove = {
  id: 5,
  i: 0,
  j: 1,
  form: 0,
  sa: 1,
  sb: 1,
  label: "y = 2x + 3",
  x1: -6.5,
  y1: -10,
  x2: 3.5,
  y2: 10,
};

export function matchState(
  overrides: Partial<Omit<MatchStateMessage, "view">> & { view?: Partial<MatchStateMessage["view"]> } = {},
): MatchStateMessage {
  const { view, ...rest } = overrides;
  return {
    type: "state",
    seat: 1,
    division: "plain",
    players: [
      { rating: 1600.4, rd: 80 },
      { rating: 1500.4, rd: 90 },
    ],
    connected: [true, true],
    remainingMs: 60_000,
    result: null,
    view: {
      viewer: 1,
      rules: { turns: 16 },
      turn: 1,
      current: 1,
      first: 0,
      over: false,
      deckCount: 38,
      hand: [
        { rank: 2, label: "2", suit: "♠", value: 2 },
        { rank: 3, label: "3", suit: "♥", value: 3 },
      ],
      oppHandCount: 6,
      segments: [{ owner: 0, x1: -10, y1: 0, x2: 10, y2: 0, label: "y = 0", turn: 0 }],
      claims: [],
      scores: [4, 0],
      scoresExact: ["4", "0"],
      legal: [MOVE],
      history: [],
      winner: null,
      ...view,
    },
    ...rest,
  };
}
