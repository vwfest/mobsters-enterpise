import { describe, expect, it } from "vitest";
import { generateTestnetKeypair } from "../api/_lib/custody";
import { createStarterPackHandler, PACK_LEASE_MS } from "../api/starter-pack";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { issueGoogleSession } from "../api/_lib/googleJwt";

const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";
const SUB = "11111111-2222-4333-8444-555555555555";

function b32(bytes: Uint8Array) { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, v = 0, out = ""; for (const b of bytes) { v = (v << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out += A[(v >>> bits) & 31]; } } if (bits) out += A[(v << (5 - bits)) & 31]; return out; }
function crc16(bytes: Uint8Array) { let crc = 0; for (const b of bytes) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; } return crc; }
function secretStr(seed: Uint8Array) { const body = new Uint8Array(33); body[0] = 18 << 3; body.set(seed, 1); const c = crc16(body); const full = new Uint8Array(35); full.set(body); full[33] = c & 255; full[34] = c >> 8; return b32(full); }

function mockRes() {
  let statusCode = 200; let body: any = null;
  const res: ApiResponse = { setHeader() {}, status(c) { statusCode = c; return res; }, json(p) { body = p; }, end() {} };
  return { res, get statusCode() { return statusCode; }, get body() { return body; } };
}

async function world() {
  const dist = await generateTestnetKeypair();
  const cust = await generateTestnetKeypair();
  const packs: Record<string, any>[] = [];
  const sent: string[] = [];
  const chain = new Map<string, string>();
  const ctl = { send: "ok" as "ok" | "throw" | "try_again" };
  const today = new Date().toISOString().slice(0, 10);
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    if (u.pathname === "/rest/v1/rpc/me_reserve_starter_pack") {
      const a = JSON.parse(String(init?.body));
      const ex = packs.find((p) => p.google_user_id === a.p_google);
      if (ex && ex.status !== "failed") return Response.json("already_claimed");
      if (ex) Object.assign(ex, { status: "reserved", tx_hash: null, updated_at: new Date().toISOString() });
      else packs.push({ google_user_id: a.p_google, day: today, status: "reserved", tx_hash: null, updated_at: new Date().toISOString() });
      return Response.json("reserved");
    }
    if (u.hostname === "horizon-testnet.stellar.org") return Response.json({ sequence: "77", balances: [{ asset_code: "USDC", asset_issuer: "GDHHEXA322ZRBIFZ6TGPKIOPROILDZEXNEALFMD26L4ZFHHCUHOLT24Z" }] });
    if (u.hostname === "soroban-testnet.stellar.org") {
      const b = JSON.parse(String(init?.body));
      if (b.method === "simulateTransaction") return Response.json({ result: { transactionData: btoa("\0\0\0\0"), minResourceFee: "500", results: [{ auth: [] }] } });
      if (b.method === "sendTransaction") {
        sent.push(b.params.transaction);
        if (ctl.send === "throw") throw new Error("down");
        if (ctl.send === "try_again") return Response.json({ result: { status: "TRY_AGAIN_LATER" } });
        return Response.json({ result: { status: "PENDING" } });
      }
      if (b.method === "getTransaction") return Response.json({ result: { status: chain.get(b.params.hash) ?? "SUCCESS" } });
    }
    const table = u.pathname.split("/").pop();
    const q = u.searchParams;
    const id = q.get("google_user_id")?.replace("eq.", "");
    if ((init?.method ?? "GET") === "PATCH") {
      const hit = packs.filter((p) => p.google_user_id === id && (!q.get("status") || p.status === q.get("status")!.replace("eq.", "")) && (!q.get("updated_at") || p.updated_at === q.get("updated_at")!.replace("eq.", "")));
      for (const p of hit) Object.assign(p, JSON.parse(String(init?.body)));
      return Response.json(hit.map((p) => ({ ...p })));
    }
    if (table === "me_custodial_accounts") return Response.json([{ google_user_id: id, public_key: cust.publicKey, enc_secret: "x", iv: "y", key_version: 1, funded_at: "2026-12-30T00:00:00Z" }]);
    if (table === "me_starter_packs") return Response.json(packs.filter((p) => p.google_user_id === id).map((p) => ({ ...p })));
    return Response.json([]);
  };
  const ENV: Record<string, string | undefined> = { SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", ME_DISTRIBUTOR_SECRET: secretStr(dist.seed), ME_DISTRIBUTOR_PUBLIC: dist.publicKey };
  return { packs, sent, chain, ctl, fetchImpl, ENV };
}

async function call(w: Awaited<ReturnType<typeof world>>, nowMs: number, method = "POST") {
  const h = createStarterPackHandler({ env: () => w.ENV, fetchImpl: w.fetchImpl as any, now: () => nowMs, sleep: async () => {}, rateLimiter: createRateLimiter(100000) });
  const m = mockRes();
  await h({ method, headers: { cookie: "me_google=" + (await issueGoogleSession(w.ENV as any, SUB, nowMs)), "x-forwarded-for": "10.88." + Math.floor(Math.random() * 250) + "." + Math.floor(Math.random() * 250) }, body: {} }, m.res);
  return m;
}

function stuck(w: Awaited<ReturnType<typeof world>>, T: number, hash: string | null, validUntil: number | null) {
  w.packs.push({ google_user_id: SUB, day: "2026-12-30", status: "reserved", tx_hash: hash, updated_at: new Date(T - PACK_LEASE_MS - 5000).toISOString(), valid_until: validUntil === null ? null : new Date(validUntil).toISOString() });
}

describe("starter pack lease recovery", () => {
  it("unknown send keeps the pack reserved with hash and time bound; replay within lease does not resend", async () => {
    const w = await world();
    const T = Date.now();
    w.ctl.send = "throw";
    const r = await call(w, T);
    expect(r.statusCode).toBe(202);
    expect(w.packs[0].status).toBe("reserved");
    expect(w.packs[0].tx_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(w.packs[0].valid_until).toBeTruthy();
    w.ctl.send = "ok";
    const again = await call(w, T + 1000);
    expect(again.statusCode).toBe(409);
    expect(w.sent).toHaveLength(1);
  });
  it("TRY_AGAIN_LATER is treated as unknown, not failed", async () => {
    const w = await world();
    w.ctl.send = "try_again";
    expect((await call(w, Date.now())).statusCode).toBe(202);
    expect(w.packs[0].status).toBe("reserved");
  });
  it("after the lease, SUCCESS on chain marks sent without resending", async () => {
    const w = await world();
    const T = Date.now();
    stuck(w, T, "ab".repeat(32), T - 60_000);
    w.chain.set("ab".repeat(32), "SUCCESS");
    const g = await call(w, T, "GET");
    expect(g.body.claimed).toBe(true);
    expect(g.body.tx_hash).toBe("ab".repeat(32));
    expect((await call(w, T)).statusCode).toBe(409);
    expect(w.sent).toHaveLength(0);
  });
  it("after the lease, FAILED on chain allows exactly one retry", async () => {
    const w = await world();
    const T = Date.now();
    stuck(w, T, "ab".repeat(32), T - 60_000);
    w.chain.set("ab".repeat(32), "FAILED");
    await call(w, T, "GET");
    expect(w.packs[0].status).toBe("failed");
    const rs = await Promise.all([call(w, T), call(w, T), call(w, T)]);
    expect(w.sent).toHaveLength(1);
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
  });
  it("NOT_FOUND before the time bound: no retry; after expiry: one retry even with concurrent requests", async () => {
    const w = await world();
    const T = Date.now();
    stuck(w, T, "ab".repeat(32), T + 60_000);
    w.chain.set("ab".repeat(32), "NOT_FOUND");
    expect((await call(w, T)).statusCode).toBe(409);
    expect(w.sent).toHaveLength(0);
    w.packs[0].valid_until = new Date(T - 60_000).toISOString();
    const rs = await Promise.all(Array.from({ length: 6 }, () => call(w, T)));
    expect(w.sent).toHaveLength(1);
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
  });
  it("expired reserved pack with no prepared tx is retried once", async () => {
    const w = await world();
    const T = Date.now();
    stuck(w, T, null, null);
    const rs = await Promise.all([call(w, T), call(w, T)]);
    expect(w.sent).toHaveLength(1);
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
  });
  it("reserved pack within lease is never touched", async () => {
    const w = await world();
    const T = Date.now();
    stuck(w, T, null, null);
    w.packs[0].updated_at = new Date(T - 5000).toISOString();
    expect((await call(w, T)).statusCode).toBe(409);
    expect(w.packs[0].status).toBe("reserved");
    expect(w.sent).toHaveLength(0);
  });
  it("STRESS: 150 requests over stuck packs never double-send", async () => {
    const w = await world();
    const T = Date.now();
    stuck(w, T, "ab".repeat(32), T - 60_000);
    w.chain.set("ab".repeat(32), "NOT_FOUND");
    await Promise.all(Array.from({ length: 150 }, (_, i) => call(w, T, i % 3 === 0 ? "GET" : "POST")));
    expect(w.sent.length).toBeLessThanOrEqual(1);
  });
});
