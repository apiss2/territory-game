import type { ClientMessage } from "../../web/src/protocol.js";

const MAX_LENGTH = 128;
const MAX_U32 = 0xffffffff;

function isU32(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_U32;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function parseClientMessage(raw: string | ArrayBuffer): ClientMessage | null {
  if (typeof raw !== "string" || raw.length > MAX_LENGTH) return null;
  const value = parseJson(raw);
  if (typeof value !== "object" || value === null || !("type" in value)) return null;
  if (value.type === "resign") return { type: "resign" };
  if (value.type !== "play" || !("turn" in value) || !("id" in value)) return null;
  const { turn, id } = value;
  return isU32(turn) && isU32(id) ? { type: "play", turn, id } : null;
}
