import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi, afterEach } from "vitest";
import { Root } from "../src/Root";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { createPresenceHandler } from "../api/presence";
import { createAttacksHandler } from "../api/attacks";
import { createCustodialHandler } from "../api/custodial";
import { createStarterPackHandler } from "../api/starter-pack";
import { createDepositCapHandler } from "../api/deposit-cap";
import { createUsernameHandler } from "../api/username";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";

function mockRes() {
  let statusCode = 200; let body: any = null; const headers: Record<string, string | string[]> = {};
  const res: ApiResponse = { setHeader(n, v) { headers[n.toLowerCase()] = v; }, status(c) { statusCode = c; return res; }, json(p) { body = p; }, end() {} };
  return { res, get statusCode() { return statusCode; }, get body() { return body; } };
}
const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";
const env = () => ({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", SUPABASE_ANON_KEY: "anon", ME_AUTH_SECRET: "auth-secret-placeholder-for-tests-0123456789" });
const noDb = vi.fn(async () => { throw new Error("anonymous request must not reach the database"); });

afterEach(() => vi.unstubAllGlobals());

describe("anonymous visitors cannot play", () => {
  it("signed-out /play renders only the sign-in screen", () => {
    vi.stubGlobal("window", { location: { pathname: "/play", hash: "", search: "" }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
    const html = renderToStaticMarkup(React.createElement(Root, { location: { pathname: "/play", hash: "" } }));
    expect(html).toContain('data-testid="play-signin"');
    expect(html).toContain("Connect Freighter wallet");
    expect(html).toContain("Sign in with Google");
    expect(html).toContain('href="/judges"');
    for (const game of ["Syndicate HUD", "hq-panel", "targets-panel", "raid-alerts-btn", "nav-"]) expect(html).not.toContain(game);
  });

  it("landing page has one Play CTA and a Judges sandbox link", () => {
    const html = renderToStaticMarkup(React.createElement(Root, { location: { pathname: "/", hash: "" } }));
    expect(html.match(/href="\/play"/g)).toHaveLength(1);
    expect(html).toContain("Judges sandbox");
  });

  it("/judges stays open without sign-in and its code makes no API calls", () => {
    vi.stubGlobal("window", { location: { pathname: "/judges", hash: "", search: "" }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
    const html = renderToStaticMarkup(React.createElement(Root, { location: { pathname: "/judges", hash: "" } }));
    expect(html).toContain('aria-label="Syndicate HUD"');
    expect(html).not.toContain('data-testid="play-signin"');
    const demo = readFileSync(new URL("../src/engine/judgesDemo.ts", import.meta.url), "utf8");
    expect(demo).not.toMatch(/fetch\(|\/api\//);
  });

  const cases: Array<[string, () => any, string, any]> = [
    ["presence POST", () => createPresenceHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() }), "POST", { player_id: "ent_x", enterprise_name: "Anon", rank_tier: 1, network_mode: "sandbox" }],
    ["attacks POST", () => createAttacksHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() }), "POST", {}],
    ["custodial GET", () => createCustodialHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() } as any), "GET", undefined],
    ["custodial POST", () => createCustodialHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() } as any), "POST", { action: "create_enterprise" }],
    ["starter-pack GET", () => createStarterPackHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() } as any), "GET", undefined],
    ["starter-pack POST", () => createStarterPackHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() } as any), "POST", {}],
    ["deposit-cap GET", () => createDepositCapHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() } as any), "GET", undefined],
    ["deposit-cap POST", () => createDepositCapHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() } as any), "POST", { amount_stroops: "100" }],
    ["username POST", () => createUsernameHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() } as any), "POST", { username: "Anon" }],
  ];

  for (const [name, make, method, body] of cases) {
    it(name + " rejects an anonymous request with 401", async () => {
      const m = mockRes();
      await make()({ method, headers: {}, body }, m.res);
      expect(m.statusCode).toBe(401);
    });
    it(name + " rejects a forged session cookie with 401", async () => {
      const m = mockRes();
      await make()({ method, headers: { cookie: "me_session=forged.token; me_google=forged.token" }, body }, m.res);
      expect(m.statusCode).toBe(401);
    });
  }

  it("fuzz: random cookies never authorize a game write", async () => {
    let seed = 99;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < 80; i++) {
      const junk = Array.from({ length: 1 + Math.floor(rnd() * 40) }, () => String.fromCharCode(33 + Math.floor(rnd() * 90))).join("").replace(/[;,]/g, "x");
      const cookie = (rnd() < 0.5 ? "me_session=" : "me_google=") + junk;
      const m = mockRes();
      const h = rnd() < 0.5 ? createPresenceHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() }) : createAttacksHandler({ env, fetchImpl: noDb as any, rateLimiter: createRateLimiter() });
      await h({ method: "POST", headers: { cookie }, body: { player_id: "ent_x", enterprise_name: "Anon", rank_tier: 1 } }, m.res);
      expect([400, 401, 403]).toContain(m.statusCode);
      expect(m.statusCode).not.toBe(200);
    }
  });

  it("public read-only presence and attacks feeds stay readable for the sign-in flow", async () => {
    for (const h of [createPresenceHandler({ env: () => ({}), rateLimiter: createRateLimiter() }), createAttacksHandler({ env: () => ({}), rateLimiter: createRateLimiter() })]) {
      const m = mockRes();
      await h({ method: "GET", headers: {} }, m.res);
      expect(m.statusCode).toBe(200);
    }
  });
});
