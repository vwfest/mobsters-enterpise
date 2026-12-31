import { GAME_CONTRACT } from "../api/_lib/txGuard";
import { describe, expect, it } from "vitest";
import { createCustodialHandler, LEASE_MS } from "../api/custodial";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { issueGoogleSession } from "../api/_lib/googleJwt";
import { encryptSeed, generateTestnetKeypair } from "../api/_lib/custody";

const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";
const SUB = "11111111-2222-4333-8444-555555555555";
const ENV = { SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", ME_CUSTODY_KEY: "custody-test-key-0123456789abcdef0123456789" };

function mockRes() {
  let statusCode = 200; let body: any = null;
  const res: ApiResponse = { setHeader() {}, status(c) { statusCode = c; return res; }, json(p) { body = p; }, end() {} };
  return { res, get statusCode() { return statusCode; }, get body() { return body; } };
}

async function world() {
  const kp = await generateTestnetKeypair();
  const enc = (await encryptSeed(ENV, SUB, kp.seed))!;
  const accounts = [{ google_user_id: SUB, public_key: kp.publicKey, ...enc, funded_at: new Date().toISOString() }];
  const actions: Record<string, any>[] = [];
  const deposits: Record<string, any>[] = [];
  const reservations: Record<string, any>[] = [];
  const sent: string[] = [];
  const chain = new Map<string, string>(); // hash -> status
  const ctl = { sendMode: "ok" as "ok" | "throw" | "try_again", txStatus: "SUCCESS" };
  let seq = 100n;
  let lock: Promise<void> = Promise.resolve();
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    if (u.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = u.pathname.split("/").pop()!;
      const a = JSON.parse(String(init?.body));
      // serialize like pg_advisory_xact_lock
      let release!: () => void;
      const prev = lock;
      lock = new Promise<void>((r) => (release = r));
      await prev;
      try {
        await new Promise((r) => setTimeout(r, 2));
        if (fn === "me_reserve_custodial_deposit") {
          const ex = reservations.find((r) => r.g === a.p_google && r.k === a.p_idem);
          if (ex && ex.state !== "released") return Response.json("already_reserved");
          const logged = deposits.filter((d) => d.wallet_address === a.p_wallet && d.round_id === a.p_round).reduce((t, d) => t + BigInt(d.amount_stroops), 0n);
          const held = reservations.filter((r) => r.w === a.p_wallet && r.state === "reserved").reduce((t, r) => t + BigInt(r.amt), 0n);
          const base = logged > BigInt(a.p_chain_total) ? logged : BigInt(a.p_chain_total);
          if (base + held + BigInt(a.p_amount) > BigInt(a.p_cap)) return Response.json("over_cap");
          if (ex) Object.assign(ex, { state: "reserved", amt: a.p_amount });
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
      } finally {
        release();
      }
    }
    if (u.hostname === "horizon-testnet.stellar.org") return Response.json({ sequence: (seq++).toString() });
    if (u.hostname === "soroban-testnet.stellar.org") {
      const b = JSON.parse(String(init?.body));
      if (b.method === "getHealth") return Response.json({ result: { oldestLedger: 1 } });
      if (b.method === "getEvents") return Response.json({ result: { events: [] } });
      if (b.method === "simulateTransaction") return Response.json({ result: { transactionData: btoa("\0\0\0\0"), minResourceFee: "1000", results: [{ auth: [] }] } });
      if (b.method === "sendTransaction") {
        sent.push(b.params.transaction);
        if (ctl.sendMode === "throw") throw new Error("network down");
        if (ctl.sendMode === "try_again") return Response.json({ result: { status: "TRY_AGAIN_LATER", hash: "00".repeat(32) } });
        return Response.json({ result: { status: "PENDING", hash: "00".repeat(32) } });
      }
      if (b.method === "getTransaction") return Response.json({ result: { status: chain.get(b.params.hash) ?? ctl.txStatus } });
    }
    const table = u.pathname.split("/").pop();
    const method = init?.method ?? "GET";
    const q = u.searchParams;
    const eq = (k: string) => q.get(k)?.replace(/^eq\./, "");
    const store = table === "me_custodial_accounts" ? accounts : table === "me_custodial_actions" ? actions : deposits;
    if (method === "GET") {
      let out: any[] = store;
      for (const col of ["google_user_id", "idempotency_key", "wallet_address", "round_id"]) if (q.get(col)) out = out.filter((r) => String(r[col]) === eq(col));
      return Response.json(out.map((r) => ({ ...r })));
    }
    if (method === "POST") {
      const body = JSON.parse(String(init?.body));
      if (table === "me_custodial_actions") {
        await new Promise((r) => setTimeout(r, 1));
        if (actions.some((r) => r.google_user_id === body.google_user_id && r.idempotency_key === body.idempotency_key)) return new Response("{}", { status: 409 });
      }
      store.push({ tx_hash: null, attempts: 1, ...body });
      return new Response(null, { status: 201 });
    }
    if (method === "PATCH") {
      const hit = actions.filter((r) => r.google_user_id === eq("google_user_id") && r.idempotency_key === eq("idempotency_key") && (!q.get("status") || r.status === eq("status")) && (!q.get("updated_at") || r.updated_at === eq("updated_at")));
      for (const r of hit) Object.assign(r, JSON.parse(String(init?.body)));
      return Response.json(hit);
    }
    return new Response("[]", { status: 404 });
  };
  return { kp, accounts, actions, deposits, reservations, sent, chain, ctl, fetchImpl };
}

async function call(w: Awaited<ReturnType<typeof world>>, body: unknown, nowMs: number) {
  const h = createCustodialHandler({ env: () => ENV, fetchImpl: w.fetchImpl as any, now: () => nowMs, sleep: async () => {}, rateLimiter: createRateLimiter(100000) });
  const m = mockRes();
  await h({ method: "POST", headers: { cookie: "me_google=" + (await issueGoogleSession(ENV, SUB, nowMs)), "x-forwarded-for": "10.55." + Math.floor(Math.random() * 250) + ".1" }, body }, m.res);
  return m;
}

describe("custodial deposit cap is atomic", () => {
  it("concurrent deposits with different idempotency keys cannot exceed $1,000", async () => {
    const w = await world();
    const T = Date.now();
    // 10 concurrent deposits of 150 USDC each = 1,500 USDC attempted; at most 6 fit (900), so try 100 USDC x 15.
    const rs = await Promise.all(Array.from({ length: 15 }, (_, i) => call(w, { action: "deposit_cash", params: { amount: "1000000000" }, idempotency_key: "conc-" + String(i).padStart(4, "0") }, T)));
    const ok = rs.filter((r) => r.statusCode === 200).length;
    expect(ok).toBe(10);
    expect(rs.filter((r) => r.statusCode === 409)).toHaveLength(5);
    const total = w.deposits.reduce((t, d) => t + BigInt(d.amount_stroops), 0n);
    expect(total).toBe(10_000_000_000n);
    expect(w.sent).toHaveLength(10);
  });
  it("mixed concurrent deposit_cash and create_enterprise respect the cap exactly", async () => {
    const w = await world();
    const T = Date.now();
    w.deposits.push({ wallet_address: w.kp.publicKey, round_id: 1, amount_stroops: "9999999999" });
    const rs = await Promise.all([
      call(w, { action: "deposit_cash", params: { amount: "1" }, idempotency_key: "edge-exact-1" }, T),
      call(w, { action: "create_enterprise", params: { name: "Cartel", initial_deposit: "1" }, idempotency_key: "edge-exact-2" }, T),
    ]);
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(w.sent).toHaveLength(1);
  });
  it("a failed deposit releases its reservation", async () => {
    const w = await world();
    const T = Date.now();
    w.ctl.txStatus = "FAILED";
    const r = await call(w, { action: "deposit_cash", params: { amount: "10000000000" }, idempotency_key: "fail-rel-01" }, T);
    expect(r.statusCode).toBe(422);
    expect(w.reservations[0].state).toBe("released");
    w.ctl.txStatus = "SUCCESS";
    const r2 = await call(w, { action: "deposit_cash", params: { amount: "10000000000" }, idempotency_key: "fail-rel-02" }, T);
    expect(r2.statusCode).toBe(200);
  });
});

describe("stuck idempotency keys (lease)", () => {
  async function stuck(w: Awaited<ReturnType<typeof world>>, key: string, T: number, withHash: boolean) {
    w.actions.push({
      google_user_id: SUB,
      idempotency_key: key,
      request_hash: await (await import("../api/_lib/auth")).sha256Hex(GAME_CONTRACT + ":" + JSON.stringify({ action: "lock_cash", params: { amount: "5" } })),
      action: "lock_cash",
      status: "pending",
      tx_hash: withHash ? "ab".repeat(32) : null,
      updated_at: new Date(T - LEASE_MS - 1000).toISOString(),
      valid_until: withHash ? new Date(T - 60_000).toISOString() : null,
      attempts: 1,
    });
  }
  const body = (key: string) => ({ action: "lock_cash", params: { amount: 5 }, idempotency_key: key });

  it("within the lease a pending replay is refused and nothing is submitted", async () => {
    const w = await world();
    const T = Date.now();
    await stuck(w, "lease-in-01", T, false);
    w.actions[0].updated_at = new Date(T - 10_000).toISOString();
    const r = await call(w, body("lease-in-01"), T);
    expect(r.statusCode).toBe(409);
    expect(w.sent).toHaveLength(0);
  });
  it("expired lease with no prepared tx: retry submits exactly once, even with concurrent replays", async () => {
    const w = await world();
    const T = Date.now();
    await stuck(w, "lease-nohash", T, false);
    const rs = await Promise.all(Array.from({ length: 8 }, () => call(w, body("lease-nohash"), T)));
    expect(w.sent).toHaveLength(1);
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(w.actions[0].attempts).toBe(2);
  });
  it("expired lease with hash found SUCCESS on chain: returns stored hash, never resubmits", async () => {
    const w = await world();
    const T = Date.now();
    await stuck(w, "lease-succ-1", T, true);
    w.chain.set("ab".repeat(32), "SUCCESS");
    const r = await call(w, body("lease-succ-1"), T);
    expect(r.statusCode).toBe(200);
    expect(r.body.tx_hash).toBe("ab".repeat(32));
    expect(w.sent).toHaveLength(0);
    expect(w.actions[0].status).toBe("submitted");
  });
  it("expired lease with hash FAILED on chain: marks failed, never resubmits", async () => {
    const w = await world();
    const T = Date.now();
    await stuck(w, "lease-fail-1", T, true);
    w.chain.set("ab".repeat(32), "FAILED");
    const r = await call(w, body("lease-fail-1"), T);
    expect(r.statusCode).toBe(409);
    expect(w.sent).toHaveLength(0);
    expect(w.actions[0].status).toBe("failed");
  });
  it("NOT_FOUND before the tx time bound passes: waits, no resubmit; after expiry: retries once", async () => {
    const w = await world();
    const T = Date.now();
    await stuck(w, "lease-nf-001", T, true);
    w.chain.set("ab".repeat(32), "NOT_FOUND");
    w.actions[0].valid_until = new Date(T + 30_000).toISOString();
    const wait = await call(w, body("lease-nf-001"), T);
    expect(wait.statusCode).toBe(409);
    expect(w.sent).toHaveLength(0);
    w.actions[0].valid_until = new Date(T - 60_000).toISOString();
    w.actions[0].updated_at = new Date(T - LEASE_MS - 1000).toISOString();
    const rs = await Promise.all([call(w, body("lease-nf-001"), T), call(w, body("lease-nf-001"), T), call(w, body("lease-nf-001"), T)]);
    expect(w.sent).toHaveLength(1);
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
  });
  it("unknown send outcome keeps the record pending with its hash (no premature failure)", async () => {
    const w = await world();
    const T = Date.now();
    w.ctl.sendMode = "throw";
    const r = await call(w, body("send-throw1"), T);
    expect(r.statusCode).toBe(202);
    expect(w.actions[0].status).toBe("pending");
    expect(w.actions[0].tx_hash).toMatch(/^[0-9a-f]{64}$/);
    const replay = await call(w, body("send-throw1"), T);
    expect(replay.statusCode).toBe(409);
    expect(w.sent).toHaveLength(1);
  });
  it("STRESS: 200 replays of stuck keys across 20 keys never double-submit", async () => {
    const w = await world();
    const T = Date.now();
    for (let k = 0; k < 20; k++) await stuck(w, "stress-key-" + String(k).padStart(2, "0"), T, k % 2 === 0);
    for (let k = 0; k < 20; k += 2) w.chain.set("ab".repeat(32), "NOT_FOUND");
    await Promise.all(Array.from({ length: 200 }, (_, i) => call(w, body("stress-key-" + String(i % 20).padStart(2, "0")), T)));
    expect(w.sent.length).toBeLessThanOrEqual(20);
    expect(w.sent.length).toBe(20);
  });
});
