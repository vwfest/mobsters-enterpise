import { describe, expect, it, vi } from "vitest";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { createPresenceHandler } from "../api/presence";
import { createAttacksHandler } from "../api/attacks";
import { createCustodialHandler } from "../api/custodial";
import { createStarterPackHandler } from "../api/starter-pack";
import { createDepositCapHandler } from "../api/deposit-cap";
import { createUsernameHandler } from "../api/username";
import { deriveKey, issueSessionToken, SESSION_TTL_SEC } from "../api/_lib/auth";
import { issueGoogleSession, GOOGLE_TTL_SEC } from "../api/_lib/googleJwt";
import { generateTestnetKeypair } from "../api/_lib/custody";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";

function mockRes() {
  let statusCode = 200; let body: any = null;
  const res: ApiResponse = { setHeader() {}, status(c) { statusCode = c; return res; }, json(p) { body = p; }, end() {} };
  return { res, get statusCode() { return statusCode; }, get body() { return body; } };
}
const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";
const env = () => ({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", SUPABASE_ANON_KEY: "anon", ME_SESSION_SECRET: "session-secret-placeholder-for-tests-0123456789", ME_CUSTODY_KEY: "custody-test-key-0123456789abcdef0123456789" });
const db = vi.fn(async () => Response.json([]));

type Make = () => any;
const endpoints: Array<[string, Make, string, any]> = [
  ["presence POST", () => createPresenceHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) }), "POST", { player_id: "ent_x", enterprise_name: "Edge", rank_tier: 1, network_mode: "sandbox" }],
  ["attacks POST", () => createAttacksHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) }), "POST", {}],
  ["custodial GET", () => createCustodialHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) } as any), "GET", undefined],
  ["custodial POST", () => createCustodialHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) } as any), "POST", { action: "create_enterprise" }],
  ["starter-pack GET", () => createStarterPackHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) } as any), "GET", undefined],
  ["starter-pack POST", () => createStarterPackHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) } as any), "POST", {}],
  ["deposit-cap GET", () => createDepositCapHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) } as any), "GET", undefined],
  ["deposit-cap POST", () => createDepositCapHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) } as any), "POST", { amount_stroops: "100" }],
  ["username POST", () => createUsernameHandler({ env, fetchImpl: db as any, rateLimiter: createRateLimiter(100000) } as any), "POST", { username: "EdgeCase" }],
];

async function hit(make: Make, method: string, body: any, cookie: string) {
  const m = mockRes();
  await make()({ method, headers: { cookie }, body }, m.res);
  return m.statusCode;
}

describe("gauntlet: expired and tampered cookies never authorize game endpoints", () => {
  for (const [name, make, method, body] of endpoints) {
    it(name + " rejects expired wallet and Google sessions and tampered tokens", async () => {
      const w = await generateTestnetKeypair();
      const key = (await deriveKey(env(), "session-v1"))!;
      const now = Date.now();
      const expiredWallet = "me_session=" + (await issueSessionToken(key, w.publicKey, now - (SESSION_TTL_SEC + 120) * 1000));
      const expiredGoogle = "me_google=" + (await issueGoogleSession(env() as any, "11111111-2222-4333-8444-555555555555", now - (GOOGLE_TTL_SEC + 120) * 1000));
      const fresh = await issueSessionToken(key, w.publicKey, now);
      const parts = fresh.split(".");
      const tamperedWallet = "me_session=" + parts.map((p, i) => (i === parts.length - 1 ? (p[0] === "A" ? "B" : "A") + p.slice(1) : p)).join(".");
      const g = await issueGoogleSession(env() as any, "11111111-2222-4333-8444-555555555555", now);
      const gp = g!.split(".");
      const tamperedGoogle = "me_google=" + gp.map((p, i) => (i === gp.length - 1 ? (p[0] === "A" ? "B" : "A") + p.slice(1) : p)).join(".");
      for (const cookie of [expiredWallet, expiredGoogle, tamperedWallet, tamperedGoogle, expiredWallet + "; " + expiredGoogle]) {
        expect(await hit(make, method, body, cookie), name + " " + cookie.slice(0, 12)).toBe(401);
      }
    });
  }

  it("FUZZ: random cookie switching sequences never leave a forged or expired session accepted", async () => {
    const w = await generateTestnetKeypair();
    const key = (await deriveKey(env(), "session-v1"))!;
    let seed = 4242;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < 120; i++) {
      const kind = Math.floor(rnd() * 4);
      let cookie: string;
      if (kind === 0) cookie = "me_session=" + (await issueSessionToken(key, w.publicKey, Date.now() - (SESSION_TTL_SEC + 5 + Math.floor(rnd() * 100000)) * 1000));
      else if (kind === 1) cookie = "me_google=" + (await issueGoogleSession(env() as any, "11111111-2222-4333-8444-555555555555", Date.now() - (GOOGLE_TTL_SEC + 5 + Math.floor(rnd() * 100000)) * 1000));
      else {
        const junk = Array.from({ length: 5 + Math.floor(rnd() * 60) }, () => "abcdefghijklmnopqrstuvwxyz0123456789-_."[Math.floor(rnd() * 39)]).join("");
        cookie = (kind === 2 ? "me_session=" : "me_google=") + junk;
      }
      if (rnd() < 0.5) cookie += "; " + (rnd() < 0.5 ? "me_google=" : "me_session=") + "other.junk";
      const pick = endpoints[Math.floor(rnd() * endpoints.length)];
      const status = await hit(pick[1], pick[2], pick[3], cookie);
      // 429 means the rate limiter refused it first; either way the request is not authorized.
      expect([401, 429], pick[0]).toContain(status);
    }
  });
});

describe("gauntlet: /judges isolation", () => {
  it("judges demo and route never reference API endpoints or sign-in", () => {
    const demo = readFileSync(new URL("../src/engine/judgesDemo.ts", import.meta.url), "utf8");
    expect(demo).not.toMatch(/fetch\(|\/api\/|signInWithWallet|startGoogleSignIn/);
    const root = readFileSync(new URL("../src/Root.tsx", import.meta.url), "utf8");
    expect(root).toContain('judges={route === "judges"}');
  });
});
