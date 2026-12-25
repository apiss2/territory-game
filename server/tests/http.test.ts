import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ORIGIN, call, register, requestRegistration, upgrade } from "./helpers.js";

const UNKNOWN_MATCH = "/api/match/00000000-0000-4000-8000-000000000000";

describe("/api/me", () => {
  it("registers an anonymous player and returns the profile by token", async () => {
    const { token, player, id } = await register();
    const standing = { rating: 1500, rd: 350, games: 0, wins: 0 };
    expect(player).toEqual({ plain: standing, assisted: standing });
    const res = await call("/api/me", { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(player);
    const stored = await env.DB.prepare("SELECT * FROM players WHERE id = ?").bind(id).first();
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it.each([undefined, "Bearer", "Basic abc", "Bearer short", `Bearer ${"0".repeat(64)}`])(
    "rejects authorization %s",
    async (authorization) => {
      const res = await call("/api/me", { headers: authorization ? { authorization } : {} });
      expect(res.status).toBe(401);
    },
  );

  it.each(["DELETE", "OPTIONS"])("rejects method %s without exposing the API to other origins", async (method) => {
    const res = await call("/api/me", { method, headers: { origin: "http://evil.test" } });
    expect(res.status).toBe(405);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("limits registrations per client address without storing rejected players", async () => {
    const statuses: number[] = [];
    while (statuses.length < 41) statuses.push((await requestRegistration("203.0.113.1")).status);
    const created = statuses.filter((status) => status === 201).length;
    expect(statuses.slice(0, 20)).toEqual(Array(20).fill(201));
    expect(statuses.filter((status) => status === 429)).toHaveLength(41 - created);
    expect(created).toBeLessThan(41);
    const stored = await env.DB.prepare("SELECT COUNT(*) AS count FROM players").first<{ count: number }>();
    expect(stored!.count).toBe(created);
    expect((await requestRegistration("203.0.113.2")).status).toBe(201);
  });
});

describe("websocket routes", () => {
  it("rejects bad requests before reaching a Durable Object", async () => {
    const { token } = await register();
    expect((await call("/api/unknown")).status).toBe(404);
    expect((await call("/api/match/not-a-uuid")).status).toBe(404);
    expect((await call("/api/matchmake")).status).toBe(404);
    expect((await call("/api/matchmake/other")).status).toBe(404);
    expect((await call("/api/matchmake/plain")).status).toBe(426);
    for (const origin of ["http://evil.test", "https://server.test", "http://server.test:8080", "null"]) {
      expect((await upgrade("/api/matchmake/plain", token, { origin })).status).toBe(403);
    }
    expect((await upgrade("/api/matchmake/plain", "0".repeat(64))).status).toBe(401);
    for (const protocol of ["tg", `other, ${token}`]) {
      const res = await upgrade("/api/matchmake/plain", token, { "sec-websocket-protocol": protocol });
      expect(res.status).toBe(401);
    }
    const noProtocol = await call("/api/matchmake/plain", { headers: { upgrade: "websocket", origin: ORIGIN } });
    expect(noProtocol.status).toBe(401);
    const noOrigin = await call("/api/matchmake/plain", { headers: { upgrade: "websocket" } });
    expect(noOrigin.status).toBe(403);
    expect((await upgrade(UNKNOWN_MATCH, token)).status).toBe(404);
  });
});
