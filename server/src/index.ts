import { SOCKET_PROTOCOL, type Division } from "../../web/src/protocol.js";
import { MATCHMAKER_NAME } from "./matchmaker.js";
import { findPlayerByToken, registerPlayer, type Player } from "./players.js";
import { PLAYER_HEADERS } from "./sockets.js";

export { MatchDO } from "./match.js";
export { MatchmakerDO } from "./matchmaker.js";

const QUEUE_PATH = /^\/api\/matchmake\/(plain|assisted)$/;
const MATCH_PATH = /^\/api\/match\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

function isSameOrigin(request: Request): boolean {
  return request.headers.get("origin") === new URL(request.url).origin;
}

function bearerToken(request: Request): string | null {
  return request.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1] ?? null;
}

function socketToken(request: Request): string | null {
  const [protocol, token] = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((s) => s.trim());
  return protocol === SOCKET_PROTOCOL && token ? token : null;
}

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

async function handleRegistration(request: Request, env: Env): Promise<Response> {
  const { success } = await env.REGISTRATION_LIMIT.limit({ key: request.headers.get("cf-connecting-ip")! });
  return success
    ? Response.json(await registerPlayer(env.DB, Date.now()), { status: 201 })
    : fail(429, "too_many_registrations");
}

async function handleMe(request: Request, env: Env): Promise<Response> {
  if (request.method === "POST") return handleRegistration(request, env);
  if (request.method !== "GET") return fail(405, "method_not_allowed");
  const player = await findPlayerByToken(env.DB, bearerToken(request));
  return player ? Response.json(player.profile) : fail(401, "unauthorized");
}

interface SocketTarget {
  stub: Fetcher;
  headersFor(player: Player): Record<string, string>;
}

function socketTarget(env: Env, pathname: string): SocketTarget | null {
  const division = pathname.match(QUEUE_PATH)?.[1] as Division | undefined;
  if (division) {
    return {
      stub: env.MATCHMAKER.getByName(MATCHMAKER_NAME),
      headersFor: ({ profile }) => ({
        [PLAYER_HEADERS.division]: division,
        [PLAYER_HEADERS.rating]: String(profile[division].rating),
      }),
    };
  }
  const matchId = pathname.match(MATCH_PATH)?.[1];
  return matchId ? { stub: env.MATCH.getByName(matchId), headersFor: () => ({}) } : null;
}

function forwardedRequest(request: Request, player: Player, target: SocketTarget): Request {
  const headers = new Headers(request.headers);
  headers.delete("sec-websocket-protocol");
  for (const [name, value] of Object.entries({ [PLAYER_HEADERS.id]: player.id, ...target.headersFor(player) })) {
    headers.set(name, value);
  }
  return new Request(request, { headers });
}

async function handleSocket(request: Request, env: Env, target: SocketTarget): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return fail(426, "upgrade_required");
  if (!isSameOrigin(request)) return fail(403, "forbidden_origin");
  const player = await findPlayerByToken(env.DB, socketToken(request));
  return player ? target.stub.fetch(forwardedRequest(request, player, target)) : fail(401, "unauthorized");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/me") return handleMe(request, env);
    const target = socketTarget(env, pathname);
    return target ? handleSocket(request, env, target) : fail(404, "not_found");
  },
};
