import { describe, expect, it } from "vitest";
import { deriveKey, issueSessionToken } from "../api/_lib/auth";
import { createDepositCapHandler } from "../api/deposit-cap";
import { createAttacksHandler } from "../api/attacks";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";

const ENV = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key-placeholder-123456", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef" };
describe("wallet-signed gameplay limits", () => {
  it("limits wallet deposit records and attack records independently per wallet", async () => {
    const { generateTestnetKeypair } = await import("../api/_lib/custody");
    const wallets = [(await generateTestnetKeypair()).publicKey, (await generateTestnetKeypair()).publicKey];
    const key = (await deriveKey(ENV, "session-v1"))!;
    let time = Date.now();
    const cookies = await Promise.all(wallets.map(async (w) => "me_session=" + await issueSessionToken(key, w, time)));
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.hostname === "soroban-testnet.stellar.org") {
        const b = JSON.parse(String(init?.body));
        return Response.json({ result: b.method === "getHealth" ? { oldestLedger: 1 } : { events: [] } });
      }
      if (u.pathname.endsWith("/me_usernames")) return Response.json([{ username: "Player", username_key: "player" }]);
      if ((init?.method ?? "GET") === "POST") return new Response(null, { status: 201 });
      return Response.json([]);
    };
    const deps = { env: () => ENV, fetchImpl, now: () => time };
    const cap = createDepositCapHandler({ ...deps, rateLimiter: createRateLimiter() } as any);
    const attacks = createAttacksHandler({ ...deps, rateLimiter: createRateLimiter() } as any);

    let n = 0;
    const send = async (h: typeof cap, user: number, attack = false) => {
      let status = 200;
      let body: any;
      const res: ApiResponse = { setHeader() {}, status(c) { status = c; return res; }, json(p) { body = p; }, end() {} };
      n++;
      await h({
        method: "POST",
        headers: { cookie: cookies[user], "x-forwarded-for": "203.0.113.5" },
        body: attack ? {
          id: "atk_test_" + n, attacker_id: "ent_a", defender_id: "ent_b",
          attacker_name: "Alpha", defender_name: "Beta", attacker_tier: 3, defender_tier: 2,
          method: "hack", outcome: "attacker_won", usdc_looted_stroops: 0,
          attacker_losses: { hitmen: 0, thugs: 0, bodyguards: 0 },
          defender_losses: { hitmen: 0, thugs: 0, bodyguards: 0 },
          network_mode: "sandbox", tx_hash: null, occurred_at: new Date(time).toISOString(),
        } : { amount_stroops: "10000000", round_id: 1 },
      }, res);
      return { status, body };
    };

    for (let i = 0; i < 3; i++) expect((await send(cap, 0)).status).toBe(200);
    expect((await send(cap, 0)).status).toBe(429);
    expect((await send(cap, 1)).status).toBe(200);
    time += 1000;
    for (let i = 0; i < 3; i++) expect((await send(cap, 0)).status).toBe(200);
    expect((await send(cap, 0)).status).toBe(429);

    for (let i = 0; i < 3; i++) {
      const r = await send(attacks, 0, true);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    expect((await send(attacks, 0, true)).status).toBe(429);
    expect((await send(attacks, 1, true)).status).toBe(200);
    time += 1000;
    for (let i = 0; i < 3; i++) expect((await send(attacks, 0, true)).status).toBe(200);
  });
});
