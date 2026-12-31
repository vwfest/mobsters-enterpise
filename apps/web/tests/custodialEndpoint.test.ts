import { describe, expect, it } from "vitest";
import { createCustodialHandler } from "../api/custodial";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { issueGoogleSession } from "../api/_lib/googleJwt";
import { encryptSeed, generateTestnetKeypair } from "../api/_lib/custody";
import { decodeStellarPublicKey } from "../api/_lib/auth";
import { b64ToBytes } from "../api/_lib/txGuard";
import type { ActionLimiter } from "../api/_lib/custodialLimits";

const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";
const SUB = "11111111-2222-4333-8444-555555555555";
const OTHER = "GBQRWBE4F3LI4E4WQGKA6GGKGVCPNVJ7NXNQXMPGSCHRH57IL3TT76DK";
const ENV = { SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", ME_CUSTODY_KEY: "custody-test-key-0123456789abcdef0123456789" };
const T0 = Date.now();

function mockRes() {
  let statusCode = 200; let body: any = null;
  const res: ApiResponse = { setHeader() {}, status(c) { statusCode = c; return res; }, json(p) { body = p; }, end() {} };
  return { res, get statusCode() { return statusCode; }, get body() { return body; } };
}

async function world(opts: { funded?: boolean; simError?: boolean; sendStatus?: string; txStatus?: string } = {}) {
  const kp = await generateTestnetKeypair();
  const enc = (await encryptSeed(ENV, SUB, kp.seed))!;
  const accounts = [{ google_user_id: SUB, public_key: kp.publicKey, ...enc, funded_at: opts.funded === false ? null : new Date(T0).toISOString() }];
  const actions: Record<string, any>[] = [];
  const deposits: Record<string, any>[] = [];
  const reservations: Record<string, any>[] = [];
  const sent: string[] = [];
  let seq = 100n;
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    if (u.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = u.pathname.split("/").pop()!;
      const a = JSON.parse(String(init?.body));
      await new Promise((r) => setTimeout(r, 2));
      if (fn === "me_reserve_custodial_deposit") {
        const ex = reservations.find((r) => r.g === a.p_google && r.k === a.p_idem);
        if (ex && ex.state !== "released") return Response.json("already_reserved");
        const logged = deposits.filter((d) => d.wallet_address === a.p_wallet && d.round_id === a.p_round).reduce((t, d) => t + BigInt(d.amount_stroops), 0n);
        const held = reservations.filter((r) => r.w === a.p_wallet && r.state === "reserved").reduce((t, r) => t + BigInt(r.amt), 0n);
        const base = logged > BigInt(a.p_chain_total) ? logged : BigInt(a.p_chain_total);
        if (base + held + BigInt(a.p_amount) > BigInt(a.p_cap)) return Response.json("over_cap");
        if (ex) Object.assign(ex, { state: "reserved", amt: a.p_amount, w: a.p_wallet });
        else reservations.push({ g: a.p_google, k: a.p_idem, w: a.p_wallet, amt: a.p_amount, round: a.p_round, state: "reserved" });
        return Response.json("reserved");
      }
      const ex = reservations.find((r) => r.g === a.p_google && r.k === a.p_idem);
      if (!ex) return Response.json("missing");
      if (ex.state !== "reserved") return Response.json(ex.state);
      if (a.p_confirmed) {
        deposits.push({ wallet_address: ex.w, round_id: ex.round, amount_stroops: ex.amt });
        ex.state = "confirmed";
        return Response.json("confirmed");
      }
      ex.state = "released";
      return Response.json("released");
    }
    if (u.hostname === "horizon-testnet.stellar.org") return Response.json({ sequence: seq.toString() });
    if (u.hostname === "soroban-testnet.stellar.org") {
      const b = JSON.parse(String(init?.body));
      if (b.method === "getHealth") return Response.json({ result: { oldestLedger: 1 } });
      if (b.method === "getEvents") return Response.json({ result: { events: [] } });
      if (b.method === "simulateTransaction") return Response.json({ result: opts.simError ? { error: "boom" } : { transactionData: btoa("\0\0\0\0"), minResourceFee: "1000", results: [{ auth: [] }] } });
      if (b.method === "sendTransaction") {
        sent.push(b.params.transaction);
        seq += 1n;
        const h = Array.from(crypto.getRandomValues(new Uint8Array(32))).map((x) => x.toString(16).padStart(2, "0")).join("");
        return Response.json({ result: { status: opts.sendStatus ?? "PENDING", hash: h } });
      }
      if (b.method === "getTransaction") return Response.json({ result: { status: opts.txStatus ?? "SUCCESS" } });
    }
    const table = u.pathname.split("/").pop();
    const method = init?.method ?? "GET";
    const q = u.searchParams;
    const eq = (k: string) => q.get(k)?.replace(/^eq\./, "");
    const store = table === "me_custodial_accounts" ? accounts : table === "me_custodial_actions" ? actions : deposits;
    if (method === "GET") {
      let out: any[] = store;
      for (const col of ["google_user_id", "idempotency_key", "wallet_address", "round_id"]) if (q.get(col)) { const f = q.get(col)!; out = out.filter((r) => f.startsWith("in.(") ? f.slice(4, -1).split(",").includes(String(r[col])) : String(r[col]) === eq(col)); }
      return Response.json(out);
    }
    if (method === "POST") {
      const body = JSON.parse(String(init?.body));
      if (table === "me_custodial_actions") {
        await new Promise((r) => setTimeout(r, 1));
        if (actions.some((r) => r.google_user_id === body.google_user_id && r.idempotency_key === body.idempotency_key)) return new Response("{}", { status: 409 });
      }
      store.push({ tx_hash: null, updated_at: new Date(T0).toISOString(), attempts: 1, ...body });
      return new Response(null, { status: 201 });
    }
    if (method === "PATCH") {
      const hit = actions.filter((r) => r.google_user_id === eq("google_user_id") && r.idempotency_key === eq("idempotency_key") && (!q.get("status") || r.status === eq("status")) && (!q.get("updated_at") || r.updated_at === eq("updated_at")));
      for (const r of hit) Object.assign(r, JSON.parse(String(init?.body)));
      return Response.json(hit);
    }
    return new Response("[]", { status: 404 });
  };
  return { kp, accounts, actions, deposits, reservations, sent, fetchImpl };
}

async function cookie(sub = SUB) { return "me_google=" + (await issueGoogleSession(ENV, sub, T0)); }

async function call(w: Awaited<ReturnType<typeof world>>, body: unknown, o: { cookie?: string; method?: string; headers?: Record<string, string>; env?: any; limiter?: any; actionLimiter?: ActionLimiter } = {}) {
  const h = createCustodialHandler({ env: () => o.env ?? ENV, fetchImpl: w.fetchImpl as any, now: () => T0, sleep: async () => {}, rateLimiter: o.limiter ?? createRateLimiter(100000), actionLimiter: o.actionLimiter });
  const m = mockRes();
  await h({ method: o.method ?? "POST", headers: { cookie: o.cookie ?? (await cookie()), ...(o.headers ?? {}) }, body }, m.res);
  return m;
}

describe("/api/custodial", () => {
  it("requires a Google session", async () => {
    const w = await world();
    expect((await call(w, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001" }, { cookie: "" })).statusCode).toBe(401);
    expect((await call(w, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001" }, { cookie: "me_google=g1.abc.def" })).statusCode).toBe(401);
  });
  it("builds, signs with the custodial key, submits, and returns only the hash", async () => {
    const w = await world();
    const m = await call(w, { action: "deposit_cash", params: { amount: "5000000" }, idempotency_key: "key-00001" });
    expect(m.statusCode).toBe(200);
    expect(m.body.tx_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(w.sent).toHaveLength(1);
    const env = b64ToBytes(w.sent[0])!;
    const sig = env.subarray(env.length - 64);
    const hint = env.subarray(env.length - 68 - 4, env.length - 68);
    const raw = decodeStellarPublicKey(w.kp.publicKey)!;
    expect(Array.from(hint)).toEqual(Array.from(raw.subarray(28)));
    // verify signature over the tx hash
    const { transactionSignatureBase } = await import("../api/_lib/txGuard");
    const unsigned = env.subarray(0, env.length - 76);
    const unsignedB64 = (() => { const u = new Uint8Array(unsigned.length + 4); u.set(unsigned); let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); })();
    const base = (await transactionSignatureBase(unsignedB64, "Test SDF Network ; September 2015"))!;
    const vk = await crypto.subtle.importKey("raw", raw as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    expect(await crypto.subtle.verify("Ed25519", vk, sig as BufferSource, base as BufferSource)).toBe(true);
    const out = JSON.stringify(m.body);
    expect(out).not.toContain(w.kp.publicKey);
    expect(w.deposits).toHaveLength(1);
  });
  it("rejects client XDR, bad actions, bad amounts, missing idempotency key, cross-site", async () => {
    const w = await world();
    expect((await call(w, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001", xdr: "AAAAAg==" })).statusCode).toBe(400);
    expect((await call(w, { action: "upgrade", params: {}, idempotency_key: "key-00001" })).statusCode).toBe(400);
    expect((await call(w, { action: "deposit_cash", params: { amount: -1 }, idempotency_key: "key-00001" })).statusCode).toBe(400);
    expect((await call(w, { action: "deposit_cash", params: { amount: "99999999999999" }, idempotency_key: "key-00001" })).statusCode).toBe(400);
    expect((await call(w, { action: "deposit_cash", params: { amount: 1 } })).statusCode).toBe(400);
    expect((await call(w, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001", network_passphrase: "Public Global Stellar Network ; September 2015" })).statusCode).toBe(400);
    expect((await call(w, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001" }, { headers: { origin: "https://evil.example" } })).statusCode).toBe(403);
    expect(w.sent).toHaveLength(0);
  });
  it("replays an idempotency key without resubmitting; different body with same key is 409", async () => {
    const w = await world();
    const a = await call(w, { action: "withdraw_cash", params: { amount: 5 }, idempotency_key: "replay-0001" });
    expect(a.statusCode).toBe(200);
    const b = await call(w, { action: "withdraw_cash", params: { amount: 5 }, idempotency_key: "replay-0001" });
    expect(b.statusCode).toBe(200);
    expect(b.body.replayed).toBe(true);
    expect(b.body.tx_hash).toBe(a.body.tx_hash);
    const c = await call(w, { action: "withdraw_cash", params: { amount: 6 }, idempotency_key: "replay-0001" });
    expect(c.statusCode).toBe(409);
    expect(w.sent).toHaveLength(1);
  });
  it("concurrent identical requests submit once", async () => {
    const w = await world();
    const rs = await Promise.all(Array.from({ length: 10 }, () => call(w, { action: "lock_cash", params: { amount: 5 }, idempotency_key: "concurrent1" })));
    expect(w.sent).toHaveLength(1);
    expect(rs.filter((r) => r.statusCode === 200 && !r.body.replayed)).toHaveLength(1);
  });
  it("enforces the $1,000 round deposit cap server-side, counting earlier deposits", async () => {
    const w = await world();
    w.deposits.push({ wallet_address: w.kp.publicKey, round_id: 1, amount_stroops: "9000000000" });
    const ok = await call(w, { action: "deposit_cash", params: { amount: "1000000000" }, idempotency_key: "cap-exact-1" });
    expect(ok.statusCode).toBe(200);
    const over = await call(w, { action: "deposit_cash", params: { amount: "1" }, idempotency_key: "cap-over-001" });
    expect(over.statusCode).toBe(409);
    const init = await call(w, { action: "create_enterprise", params: { name: "Cartel", initial_deposit: "1" }, idempotency_key: "cap-create-1" });
    expect(init.statusCode).toBe(409);
    expect(w.sent).toHaveLength(1);
  });
  it("refuses when unfunded, when custody key missing, and when simulation fails", async () => {
    const un = await world({ funded: false });
    expect((await call(un, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001" })).statusCode).toBe(409);
    const w = await world();
    expect((await call(w, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001" }, { env: { ...ENV, ME_CUSTODY_KEY: undefined } })).statusCode).toBe(503);
    const se = await world({ simError: true });
    expect((await call(se, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001" })).statusCode).toBe(422);
    expect(se.sent).toHaveLength(0);
    const tf = await world({ txStatus: "FAILED" });
    expect((await call(tf, { action: "deposit_cash", params: { amount: 1 }, idempotency_key: "key-00001" })).statusCode).toBe(422);
    expect(tf.deposits).toHaveLength(0);
  });
  it("rate limits per user", async () => {
    const w = await world();
    const limiter = createRateLimiter();
    const { createActionLimiter } = await import("../api/_lib/custodialLimits");
    const actionLimiter = createActionLimiter();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await call(w, { action: "lock_cash", params: { amount: 1 }, idempotency_key: "rate-" + String(i).padStart(5, "0") }, { limiter, actionLimiter, headers: { "x-forwarded-for": "10.0.0." + (i + 1) } });
      statuses.push(r.statusCode);
    }
    expect(statuses.slice(0, 3).every((s) => s === 200)).toBe(true);
    expect(statuses[3]).toBe(429);
  });
  it("STRESS: 300 requests across keys keep idempotency and never leak secrets", async () => {
    const w = await world();
    const rs = await Promise.all(Array.from({ length: 300 }, (_, i) => call(w, { action: "lock_cash", params: { amount: 1 + (i % 7) }, idempotency_key: "stress-" + String(i % 60).padStart(4, "0") }, { headers: { "x-forwarded-for": "10.2." + (i % 250) + ".9" }, actionLimiter: { take: () => ({ allowed: true, retryAfterSec: 0 }) } })));
    expect(w.sent.length).toBe(60);
    for (const r of rs) {
      expect([200, 409]).toContain(r.statusCode);
      expect(JSON.stringify(r.body)).not.toMatch(/[GS][A-Z2-7]{55}/);
    }
  });
  it("GET reports availability without addresses", async () => {
    const w = await world();
    const m = await call(w, undefined, { method: "GET", headers: { "x-forwarded-for": "10.77.0.1" } });
    expect(m.statusCode).toBe(200);
    expect(m.body).toEqual({ available: true, funded: true, has_enterprise: true, usdc_balance: "0" });
  });
});
void OTHER;

describe("/api/custodial gameplay limits and token errors", () => {
  it("enforces 3 actions per second through the endpoint, independent of other users on the same IP", async () => {
    const { createActionLimiter } = await import("../api/_lib/custodialLimits");
    const { encryptSeed, generateTestnetKeypair } = await import("../api/_lib/custody");
    const w = await world();
    const other = "22222222-2222-4333-8444-555555555555";
    const kp = await generateTestnetKeypair();
    w.accounts.push({ ...w.accounts[0], google_user_id: other, public_key: kp.publicKey, ...(await encryptSeed(ENV, other, kp.seed))! });
    let time = T0;
    const h = createCustodialHandler({ env: () => ENV, fetchImpl: w.fetchImpl as any, now: () => time, sleep: async () => {}, actionLimiter: createActionLimiter() });
    let n = 0;
    const send = async (sub = SUB, key = "limit-key-" + ++n) => {
      const headers: Record<string, unknown> = {};
      const m = mockRes();
      m.res.setHeader = (k: string, v: any) => { headers[k] = v; };
      await h({ method: "POST", headers: { cookie: await cookie(sub), "x-forwarded-for": "203.0.113.1" }, body: { action: "withdraw_cash", params: { amount: "1" }, idempotency_key: key } }, m.res);
      return { status: m.statusCode, body: m.body, headers };
    };
    for (let i = 0; i < 3; i++) expect((await send()).status).toBe(200);
    const blocked = await send();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toBe("Too many actions. Please wait 1 second and try again.");
    expect(String(blocked.headers["Retry-After"])).toBe("1");
    expect(w.sent).toHaveLength(3);
    expect((await send(other)).status).toBe(200);
    expect((await send(SUB, "limit-key-1")).status).toBe(200);
    expect(w.sent).toHaveLength(4);
    time += 1000;
    for (let i = 0; i < 3; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });

  it("counts failed unsubmitted actions toward the same limit", async () => {
    const { createActionLimiter } = await import("../api/_lib/custodialLimits");
    const w = await world({ simError: true });
    const h = createCustodialHandler({ env: () => ENV, fetchImpl: w.fetchImpl as any, now: () => T0, sleep: async () => {}, actionLimiter: createActionLimiter() });
    const c = await cookie();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const m = mockRes();
      await h({ method: "POST", headers: { cookie: c }, body: { action: "withdraw_cash", params: { amount: "1" }, idempotency_key: "failed-key-" + i } }, m.res);
      statuses.push(m.statusCode);
    }
    expect(statuses).toEqual([422, 422, 422, 429, 429]);
    expect(w.sent).toHaveLength(0);
  });

  it("returns a wallet balance message when a deposit fails in the token contract", async () => {
    const w = await world();
    const original = w.fetchImpl;
    w.fetchImpl = (async (url: string, init?: RequestInit) => {
      if (new URL(url).hostname === "soroban-testnet.stellar.org" && init?.body && JSON.parse(String(init.body)).method === "simulateTransaction") {
        return Response.json({ result: { error: "HostError: Error(Contract, #10)" } });
      }
      return original(url, init);
    }) as any;
    const m = await call(w, { action: "deposit_cash", params: { amount: "250000000" }, idempotency_key: "deposit-empty-1" });
    expect(m.statusCode).toBe(422);
    expect(m.body.error).toMatch(/Not enough Test USDC in your Testnet account wallet/);
    expect(m.body.error).not.toMatch(/locked cash/);
    expect(w.sent).toHaveLength(0);
  });
});

describe("/api/deposit-cap for Google custodial accounts", () => {
  async function getCap(w: Awaited<ReturnType<typeof world>>, cookieValue: string, extra: Record<string, unknown> = {}) {
    const { createDepositCapHandler } = await import("../api/deposit-cap");
    const h = createDepositCapHandler({ env: () => ENV, fetchImpl: w.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter() } as any);
    const m = mockRes();
    await h({ method: "GET", headers: { cookie: cookieValue }, ...extra }, m.res);
    return m;
  }

  it("shows the confirmed initial deposit and leaves 900 USDC of room", async () => {
    const { remainingRoom } = await import("../src/engine/depositCap");
    const w = await world();
    const c = await cookie();
    expect((await getCap(w, c)).body.deposited_stroops).toBe("0");
    const created = await call(w, { action: "create_enterprise", params: { name: "Cartel", initial_deposit: "1000000000" }, idempotency_key: "create-cap-100" });
    expect(created.statusCode).toBe(200);
    expect(w.deposits).toEqual([{ wallet_address: w.kp.publicKey, round_id: 1, amount_stroops: "1000000000" }]);
    for (const extra of [{}, { url: "/api/deposit-cap?mode=custodial" }, { query: { mode: "custodial" } }]) {
      const cap = await getCap(w, c, extra);
      expect(cap.statusCode).toBe(200);
      expect(cap.body).toMatchObject({ configured: true, round_id: 1, deposited_stroops: "1000000000", cap_stroops: "10000000000" });
      expect(remainingRoom(BigInt(cap.body.deposited_stroops))).toBe(9_000_000_000n);
    }
    const status = await call(w, {}, { method: "GET" });
    expect(status.statusCode).toBe(200);
  });

  it("does not record failed creates or deposits and isolates accounts", async () => {
    const otherSub = "22222222-2222-4333-8444-555555555555";
    const failed = await world({ txStatus: "FAILED" });
    await call(failed, { action: "create_enterprise", params: { name: "Cartel", initial_deposit: "1000000000" }, idempotency_key: "create-cap-fail" });
    expect(failed.deposits).toHaveLength(0);
    expect((await getCap(failed, await cookie())).body.deposited_stroops).toBe("0");

    const w = await world();
    w.accounts.push({ ...w.accounts[0], google_user_id: otherSub, public_key: OTHER });
    w.deposits.push(
      { wallet_address: w.kp.publicKey, round_id: 1, amount_stroops: 1_000_000_000 },
      { wallet_address: w.kp.publicKey, round_id: 2, amount_stroops: "5000000000" },
      { wallet_address: OTHER, round_id: 1, amount_stroops: "3000000000" },
    );
    const own = await getCap(w, await cookie(), { url: "/api/deposit-cap?mode=custodial&wallet=" + OTHER });
    expect(own.body.deposited_stroops).toBe("1000000000");
    expect((await getCap(w, await cookie(otherSub))).body.deposited_stroops).toBe("3000000000");
    expect((await getCap(w, await cookie("33333333-2222-4333-8444-555555555555"))).body.deposited_stroops).toBe("0");
    expect((await getCap(w, "")).statusCode).toBe(401);
    expect((await getCap(w, "me_google=invalid")).statusCode).toBe(401);
  });

  it("selects the requested signed-in mode when both sessions exist and rejects client writes", async () => {
    const { deriveKey, issueSessionToken } = await import("../api/_lib/auth");
    const { createDepositCapHandler } = await import("../api/deposit-cap");
    const w = await world();
    w.deposits.push(
      { wallet_address: w.kp.publicKey, round_id: 1, amount_stroops: "1000000000" },
      { wallet_address: OTHER, round_id: 1, amount_stroops: "2000000000" },
    );
    const walletCookie = "me_session=" + await issueSessionToken((await deriveKey(ENV, "session-v1"))!, OTHER, T0);
    const both = walletCookie + "; " + await cookie();
    expect((await getCap(w, both)).body.deposited_stroops).toBe("2000000000");
    expect((await getCap(w, both, { url: "/api/deposit-cap?mode=custodial" })).body.deposited_stroops).toBe("1000000000");
    expect((await getCap(w, walletCookie, { url: "/api/deposit-cap?mode=custodial" })).statusCode).toBe(401);

    const h = createDepositCapHandler({ env: () => ENV, fetchImpl: w.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter() } as any);
    const m = mockRes();
    await h({ method: "POST", headers: { cookie: await cookie() }, body: { amount_stroops: "1", round_id: 1 } }, m.res);
    expect(m.statusCode).toBe(403);
    expect(w.deposits).toHaveLength(2);
  });

  it("uses recorded Google deposits if chain events are unavailable and fails when the account lookup fails", async () => {
    const w = await world();
    w.deposits.push({ wallet_address: w.kp.publicKey, round_id: 1, amount_stroops: "1000000000" });
    const original = w.fetchImpl;
    let failLookup = false;
    w.fetchImpl = (async (url: string, init?: RequestInit) => {
      if (new URL(url).hostname === "soroban-testnet.stellar.org") return new Response("unavailable", { status: 503 });
      if (failLookup && url.includes("me_custodial_accounts")) return new Response("unavailable", { status: 503 });
      return original(url, init);
    }) as any;
    expect((await getCap(w, await cookie())).body.deposited_stroops).toBe("1000000000");
    failLookup = true;
    expect((await getCap(w, await cookie())).statusCode).toBe(502);
  });

  it("returns the custodial Test USDC balance without exposing account secrets", async () => {
    const { TEST_USDC_ISSUER } = await import("../api/_lib/starterPack");
    const w = await world();
    const original = w.fetchImpl;
    w.fetchImpl = (async (url: string, init?: RequestInit) => {
      if (new URL(url).hostname === "horizon-testnet.stellar.org") {
        return Response.json({ sequence: "100", balances: [
          { asset_code: "USDC", asset_issuer: OTHER, balance: "999.0000000" },
          { asset_code: "USDC", asset_issuer: TEST_USDC_ISSUER, balance: "12.5000000" },
        ] });
      }
      return original(url, init);
    }) as any;
    const m = await call(w, {}, { method: "GET" });
    expect(m.body.usdc_balance).toBe("12.5000000");
    expect(JSON.stringify(m.body)).not.toContain(w.accounts[0].enc_secret);
  });
});

describe("releasing custodial deposit reservations", () => {
  it("releases the reservation when simulation fails before submission", async () => {
    const w = await world({ simError: true });
    const m = await call(w, { action: "deposit_cash", params: { amount: "250000000" }, idempotency_key: "release-sim-1" });
    expect(m.statusCode).toBe(422);
    expect(w.reservations.map((r) => r.state)).toEqual(["released"]);
    expect(w.deposits).toHaveLength(0);
  });

  it("releases the reservation when Testnet account data is unavailable", async () => {
    const w = await world();
    const original = w.fetchImpl;
    w.fetchImpl = (async (url: string, init?: RequestInit) => {
      if (new URL(url).hostname === "horizon-testnet.stellar.org") return new Response("", { status: 503 });
      return original(url, init);
    }) as any;
    const m = await call(w, { action: "deposit_cash", params: { amount: "250000000" }, idempotency_key: "release-horizon-1" });
    expect(m.statusCode).toBe(502);
    expect(w.reservations.map((r) => r.state)).toEqual(["released"]);
  });

  it.each([
    ["failed before submission", "failed", null, "NOT_FOUND", "released"],
    ["expired unknown transaction", "pending", "a".repeat(64), "NOT_FOUND", "released"],
    ["confirmed transaction", "pending", "a".repeat(64), "SUCCESS", "confirmed"],
    ["failed transaction", "pending", "a".repeat(64), "FAILED", "released"],
    ["unavailable chain", "pending", "a".repeat(64), "UNAVAILABLE", "reserved"],
  ])("reconciles an old reservation: %s", async (_name, actionStatus, hash, chainStatus, expected) => {
    const w = await world();
    const old = new Date(T0 - 10 * 60_000).toISOString();
    const key = "old-deposit-key";
    w.reservations.push({ g: SUB, k: key, w: w.kp.publicKey, amt: "10000000000", round: 1, state: "reserved" });
    w.actions.push({ google_user_id: SUB, idempotency_key: key, status: actionStatus, tx_hash: hash, updated_at: old, valid_until: old });
    const original = w.fetchImpl;
    const settled: any[] = [];
    w.fetchImpl = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/me_deposit_reservations")) {
        return Response.json(w.reservations.filter((r) => r.state === "reserved").map((r) => ({ idempotency_key: r.k, created_at: old })));
      }
      if (u.pathname.endsWith("/rpc/me_settle_custodial_deposit")) settled.push(JSON.parse(String(init?.body)));
      if (u.hostname === "soroban-testnet.stellar.org" && init?.body) {
        const b = JSON.parse(String(init.body));
        if (b.method === "getTransaction" && b.params.hash === "a".repeat(64)) {
          return chainStatus === "UNAVAILABLE" ? new Response("", { status: 503 }) : Response.json({ result: { status: chainStatus } });
        }
      }
      if (u.hostname === "horizon-testnet.stellar.org" && u.pathname.startsWith("/transactions/")) return new Response("", { status: 404 });
      if (u.hostname === "horizon-testnet.stellar.org" && u.pathname.startsWith("/ledgers/")) return Response.json({ closed_at: new Date(T0 - 60 * 60_000).toISOString() });
      return original(url, init);
    }) as any;
    const m = await call(w, { action: "deposit_cash", params: { amount: "1" }, idempotency_key: "new-deposit-key" });
    expect(w.reservations[0].state).toBe(expected);
    expect(m.statusCode).toBe(expected === "reserved" ? 409 : expected === "confirmed" ? 409 : 200);
    if (expected === "confirmed") expect(w.deposits).toHaveLength(1);
    if (expected === "reserved") expect(settled).toHaveLength(0);
  });

  it("does not release a recent reservation that may still be in flight", async () => {
    const w = await world();
    const recent = new Date(T0 - 5_000).toISOString();
    w.reservations.push({ g: SUB, k: "recent-deposit", w: w.kp.publicKey, amt: "10000000000", round: 1, state: "reserved" });
    const original = w.fetchImpl;
    w.fetchImpl = (async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname.endsWith("/me_deposit_reservations")) return Response.json([{ idempotency_key: "recent-deposit", created_at: recent }]);
      return original(url, init);
    }) as any;
    const m = await call(w, { action: "deposit_cash", params: { amount: "1" }, idempotency_key: "new-deposit-key" });
    expect(m.statusCode).toBe(409);
    expect(w.reservations[0].state).toBe("reserved");
  });
});
