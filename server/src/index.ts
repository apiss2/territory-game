import { SOCKET_PROTOCOL } from "../../web/src/protocol.js";
import { MATCHMAKER_NAME } from "./matchmaker.js";
import { findPlayerByToken, registerPlayer, type Player } from "./players.js";

export { MatchDO } from "./match.js";
export { MatchmakerDO } from "./matchmaker.js";

const MATCH_PATH = /^\/api\/match\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

function isAllowedOrigin(env: Env, origin: string | null): origin is string {
  return origin !== null && env.ALLOWED_ORIGINS.split(",").includes(origin);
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

async function handleMe(request: Request, env: Env): Promise<Response> {
  if (request.method === "POST") return Response.json(await registerPlayer(env.DB, Date.now()), { status: 201 });
  if (request.method !== "GET") return fail(405, "method_not_allowed");
  const player = await findPlayerByToken(env.DB, bearerToken(request));
  return player ? Response.json(player.profile) : fail(401, "unauthorized");
}

function forwardedRequest(request: Request, player: Player): Request {
  const headers = new Headers(request.headers);
  headers.set("x-player-id", player.id);
  headers.set("x-player-rating", String(player.profile.rating));
  headers.delete("sec-websocket-protocol");
  return new Request(request, { headers });
}

function socketTarget(env: Env, pathname: string): Fetcher | null {
  if (pathname === "/api/matchmake") return env.MATCHMAKER.getByName(MATCHMAKER_NAME);
  const matchId = pathname.match(MATCH_PATH)?.[1];
  return matchId ? env.MATCH.getByName(matchId) : null;
}

async function handleSocket(request: Request, env: Env, target: Fetcher): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return fail(426, "upgrade_required");
  if (!isAllowedOrigin(env, request.headers.get("origin"))) return fail(403, "forbidden_origin");
  const player = await findPlayerByToken(env.DB, socketToken(request));
  return player ? target.fetch(forwardedRequest(request, player)) : fail(401, "unauthorized");
}

function withCors(request: Request, env: Env, response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("vary", "Origin");
  const origin = request.headers.get("origin");
  if (isAllowedOrigin(env, origin)) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-methods", "GET, POST");
    headers.set("access-control-allow-headers", "authorization");
  }
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/me") {
      const response =
        request.method === "OPTIONS" ? new Response(null, { status: 204 }) : await handleMe(request, env);
      return withCors(request, env, response);
    }
    const target = socketTarget(env, pathname);
    return target ? handleSocket(request, env, target) : fail(404, "not_found");
  },
};
