import { describe, expect, it } from "vitest";
import { encodeStrKey, encryptSeed, generateTestnetKeypair } from "../api/_lib/custody";
import {
  DAILY_PACK_CAP,
  PACK_LABEL,
  PACK_STROOPS,
  buildPackTransfer,
  decodeStellarSecret,
  inspectPackEnvelope,
} from "../api/_lib/starterPack";
import { TESTNET_PASSPHRASE, TEST_USDC_SAC, decodeContractId } from "../api/_lib/txGuard";
import { decodeStellarPublicKey } from "../api/_lib/auth";
import { createStarterPackHandler } from "../api/starter-pack";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { issueGoogleSession } from "../api/_lib/googleJwt";

const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";
const SUB = "11111111-2222-4333-8444-555555555555";

function b32(bytes: Uint8Array) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, v = 0, out = "";
  for (const b of bytes) { v = (v << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out += A[(v >>> bits) & 31]; } }
  if (bits) out += A[(v << (5 - bits)) & 31];
  return out;
}
function crc16(bytes: Uint8Array) { let crc = 0; for (const b of bytes) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; } return crc; }
function secretStr(seed: Uint8Array) { const body = new Uint8Array(33); body[0] = 18 << 3; body.set(seed, 1); const c = crc16(body); const full = new Uint8Array(35); full.set(body); full[33] = c & 255; full[34] = c >> 8; return b32(full); }

describe("starter pack encoding", () => {
  it("decodes S secrets and rejects bad checksums and G keys", async () => {
    const kp = await generateTestnetKeypair();
    const s = secretStr(kp.seed);
    expect(Array.from(decodeStellarSecret(s)!)).toEqual(Array.from(kp.seed));
    expect(decodeStellarSecret(s.slice(0, 55) + (s[55] === "A" ? "B" : "A"))).toBeNull();
    expect(decodeStellarSecret(kp.publicKey)).toBeNull();
    expect(decodeStellarSecret(null)).toBeNull();
    void encodeStrKey;
  });
  it("builds a Testnet SAC transfer of exactly 100 Test USDC and inspects it", async () => {
    const d = await generateTestnetKeypair();
    const r = await generateTestnetKeypair();
    const env = buildPackTransfer({ distributor: d.publicKey, recipient: r.publicKey, sequence: 5n, nowSec: 1000, networkPassphrase: TESTNET_PASSPHRASE });
    expect(inspectPackEnvelope(env, d.publicKey, TESTNET_PASSPHRASE)).toBe(true);
    expect(inspectPackEnvelope(env, r.publicKey, TESTNET_PASSPHRASE)).toBe(false);
    expect(inspectPackEnvelope(env, d.publicKey, "Public Global Stellar Network ; September 2015")).toBe(false);
    const bytes = Uint8Array.from(atob(env), (c) => c.charCodeAt(0));
    const has = (needle: Uint8Array) => { const h = Array.from(bytes).join(","); return h.includes(Array.from(needle).join(",")); };
    expect(has(decodeContractId(TEST_USDC_SAC)!)).toBe(true);
    const amt = new Uint8Array(16); new DataView(amt.buffer).setBigUint64(8, PACK_STROOPS);
    expect(has(amt)).toBe(true);
    expect(() => buildPackTransfer({ distributor: d.publicKey, recipient: r.publicKey, sequence: 5n, nowSec: 1, networkPassphrase: "Public Global Stellar Network ; September 2015" })).toThrow();
    expect(() => buildPackTransfer({ distributor: d.publicKey, recipient: d.publicKey, sequence: 5n, nowSec: 1, networkPassphrase: TESTNET_PASSPHRASE })).toThrow();
    expect(PACK_STROOPS).toBe(1_000_000_000n);
    expect(DAILY_PACK_CAP).toBe(50);
    expect(PACK_LABEL).toBe("Beta · Test USDC, no real value");
  });
  it("FUZZ: mutated envelopes never pass inspection for a different source", async () => {
    const d = await generateTestnetKeypair();
    const r = await generateTestnetKeypair();
    const env = buildPackTransfer({ distributor: d.publicKey, recipient: r.publicKey, sequence: 5n, nowSec: 1000, networkPassphrase: TESTNET_PASSPHRASE });
    const bytes = Uint8Array.from(atob(env), (c) => c.charCodeAt(0));
    for (let i = 0; i < 300; i++) {
      const m = Uint8Array.from(bytes);
      const idx = 8 + Math.floor(Math.random() * 32);
      m[idx] ^= 1;
      let s = ""; for (const x of m) s += String.fromCharCode(x);
      expect(inspectPackEnvelope(btoa(s), d.publicKey, TESTNET_PASSPHRASE)).toBe(false);
    }
    void decodeStellarPublicKey;
  });
});

function mockRes() {
  let statusCode = 200; let body: any = null;
  const res: ApiResponse = { setHeader() {}, status(c) { statusCode = c; return res; }, json(p) { body = p; }, end() {} };
  return { res, get statusCode() { return statusCode; }, get body() { return body; } };
}

async function world(opts: { custodial?: boolean; wallet?: string | null } = {}) {
  const dist = await generateTestnetKeypair();
  const cust = await generateTestnetKeypair();
  const packs: Record<string, any>[] = [];
  const sent: string[] = [];
  let lock: Promise<void> = Promise.resolve();
  const today = new Date().toISOString().slice(0, 10);
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    if (u.pathname === "/rest/v1/rpc/me_reserve_starter_pack") {
      const a = JSON.parse(String(init?.body));
      let release!: () => void; const prev = lock; lock = new Promise<void>((r) => (release = r)); await prev;
      try {
        await new Promise((r) => setTimeout(r, 1));
        const ex = packs.find((p) => p.google_user_id === a.p_google);
        if (ex && ex.status !== "failed") return Response.json("already_claimed");
        if (packs.filter((p) => p.day === today && p.status !== "failed").length >= a.p_daily_cap) return Response.json("daily_cap");
        if (ex) Object.assign(ex, { status: "reserved", day: today });
        else packs.push({ google_user_id: a.p_google, recipient: a.p_recipient, kind: a.p_kind, day: today, status: "reserved", tx_hash: null });
        return Response.json("reserved");
      } finally { release(); }
    }
    if (u.hostname === "horizon-testnet.stellar.org") return Response.json({ sequence: "77", balances: [{ asset_code: "USDC", asset_issuer: "GDHHEXA322ZRBIFZ6TGPKIOPROILDZEXNEALFMD26L4ZFHHCUHOLT24Z", balance: "0" }] });
    if (u.hostname === "soroban-testnet.stellar.org") {
      const b = JSON.parse(String(init?.body));
      if (b.method === "simulateTransaction") return Response.json({ result: { transactionData: btoa("\0\0\0\0"), minResourceFee: "500", results: [{ auth: [] }] } });
      if (b.method === "sendTransaction") { sent.push(b.params.transaction); return Response.json({ result: { status: "PENDING" } }); }
      if (b.method === "getTransaction") return Response.json({ result: { status: "SUCCESS" } });
    }
    const table = u.pathname.split("/").pop();
    const q = u.searchParams;
    const id = q.get("google_user_id")?.replace("eq.", "");
    if ((init?.method ?? "GET") === "PATCH") {
      const hit = packs.filter((p) => p.google_user_id === id);
      for (const p of hit) Object.assign(p, JSON.parse(String(init?.body)));
      return Response.json(hit);
    }
    if (table === "me_custodial_accounts") return Response.json(opts.custodial === false ? [] : [{ google_user_id: id, public_key: cust.publicKey, enc_secret: "x", iv: "y", key_version: 1, funded_at: "2026-12-30T00:00:00Z" }]);
    if (table === "me_usernames") return Response.json(opts.wallet ? [{ wallet_address: opts.wallet }] : []);
    if (table === "me_starter_packs") return Response.json(packs.filter((p) => p.google_user_id === id));
    return Response.json([]);
  };
  const ENV: Record<string, string | undefined> = {
    SUPABASE_URL: SB,
    SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef",
    ME_DISTRIBUTOR_SECRET: secretStr(dist.seed),
    ME_DISTRIBUTOR_PUBLIC: dist.publicKey,
  };
  return { dist, cust, packs, sent, fetchImpl, ENV };
}

async function call(w: Awaited<ReturnType<typeof world>>, sub: string | null, method = "POST", body: unknown = {}, env?: Record<string, string | undefined>, headers: Record<string, string> = {}) {
  const h = createStarterPackHandler({ env: () => env ?? w.ENV, fetchImpl: w.fetchImpl as any, sleep: async () => {}, rateLimiter: createRateLimiter(100000) });
  const m = mockRes();
  const cookie = sub ? "me_google=" + (await issueGoogleSession(w.ENV as any, sub, Date.now())) : "";
  await h({ method, headers: { cookie, "x-forwarded-for": "10.66." + Math.floor(Math.random() * 250) + "." + Math.floor(Math.random() * 250), ...headers }, body }, m.res);
  return m;
}
const uid = (i: number) => "00000000-0000-4000-8000-" + String(i).padStart(12, "0");

describe("/api/starter-pack", () => {
  it("requires Google sign-in", async () => {
    const w = await world();
    expect((await call(w, null)).statusCode).toBe(401);
  });
  it("sends one pack to the custodial account and labels it", async () => {
    const w = await world();
    const g = await call(w, SUB, "GET");
    expect(g.body).toMatchObject({ eligible: true, claimed: false, label: PACK_LABEL });
    const m = await call(w, SUB);
    expect(m.statusCode).toBe(200);
    expect(m.body.label).toBe(PACK_LABEL);
    expect(m.body.amount_usdc).toBe("100");
    expect(w.sent).toHaveLength(1);
    expect(w.packs[0].status).toBe("sent");
    expect(w.packs[0].recipient).toBe(w.cust.publicKey);
    const again = await call(w, SUB);
    expect(again.statusCode).toBe(409);
    expect(w.sent).toHaveLength(1);
    expect(JSON.stringify(m.body)).not.toContain(w.ENV.ME_DISTRIBUTOR_SECRET);
  });
  it("sends a Google starter pack to the game-held account even if the Google account was linked to a wallet before", async () => {
    const wallet = (await generateTestnetKeypair()).publicKey;
    const w = await world({ custodial: true, wallet });
    const result = await call(w, SUB);
    expect(result.statusCode).toBe(200);
    expect(w.packs[0]).toMatchObject({ recipient: w.cust.publicKey, kind: "custodial", status: "sent" });
    expect(w.packs[0].recipient).not.toBe(wallet);
  });
  it("still sends the custodial starter pack if the Google row carries an old wallet link", async () => {
    const opts: { custodial?: boolean; wallet?: string | null } = { custodial: true, wallet: null };
    const w = await world(opts);
    const wallet = (await generateTestnetKeypair()).publicKey;
    const original = w.fetchImpl;
    w.fetchImpl = async (url: string, init?: RequestInit) => {
      const result = await original(url, init);
      if (url.includes("/rest/v1/rpc/me_reserve_starter_pack")) opts.wallet = wallet;
      return result;
    };
    const result = await call(w, SUB);
    expect(result.statusCode).toBe(200);
    expect(w.sent).toHaveLength(1);
    expect(w.packs[0]).toMatchObject({ recipient: w.cust.publicKey, kind: "custodial", status: "sent" });
  });
  it("never falls back to a previously linked wallet; refuses when no funded game-held account exists", async () => {
    const wallet = (await generateTestnetKeypair()).publicKey;
    const w = await world({ custodial: false, wallet });
    expect((await call(w, SUB)).statusCode).toBe(409);
    expect(w.packs).toHaveLength(0);
    expect(w.sent).toHaveLength(0);
    const none = await world({ custodial: false, wallet: null });
    expect((await call(none, SUB)).statusCode).toBe(409);
    expect(none.packs).toHaveLength(0);
  });
  it("rejects client recipient/amount/xdr fields, cross-site, missing distributor secret, mismatched key", async () => {
    const w = await world();
    for (const b of [{ recipient: "G" }, { amount: 5 }, { xdr: "AAAA" }, { network: "mainnet" }]) expect((await call(w, SUB, "POST", b)).statusCode).toBe(400);
    expect((await call(w, SUB, "POST", {}, undefined, { origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await call(w, SUB, "POST", {}, { ...w.ENV, ME_DISTRIBUTOR_SECRET: undefined })).statusCode).toBe(503);
    const other = await generateTestnetKeypair();
    const mm = await call(w, SUB, "POST", {}, { ...w.ENV, ME_DISTRIBUTOR_PUBLIC: other.publicKey });
    expect([500, 502]).toContain(mm.statusCode);
    expect(w.sent).toHaveLength(0);
  });
  it("concurrent claims by the same account send once", async () => {
    const w = await world();
    const rs = await Promise.all(Array.from({ length: 10 }, () => call(w, SUB)));
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(w.sent).toHaveLength(1);
  });
  it("STRESS: daily global cap of 50 holds under 120 concurrent distinct accounts", async () => {
    const w = await world();
    const rs = await Promise.all(Array.from({ length: 120 }, (_, i) => call(w, uid(i + 1))));
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(50);
    expect(rs.filter((r) => r.statusCode === 429)).toHaveLength(70);
    expect(w.sent).toHaveLength(50);
    expect(new Set(w.packs.map((p) => p.google_user_id)).size).toBe(50);
  });
});

describe("starter pack trustline regression", () => {
  it("adds the missing Test USDC trustline to a friendbot-funded custodial account before sending", async () => {
    const w = await world();
    const key = "custody-test-key-0123456789abcdef0123456789";
    const enc = (await encryptSeed({ ME_CUSTODY_KEY: key }, SUB, w.cust.seed))!;
    let trustline = false;
    const posts: string[] = [];
    const inner = w.fetchImpl;
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      const u = new URL(url);
      if (u.hostname === "horizon-testnet.stellar.org" && u.pathname === "/transactions") {
        posts.push(String(init?.body));
        trustline = true;
        return Response.json({ successful: true });
      }
      if (u.hostname === "horizon-testnet.stellar.org") {
        return Response.json({ sequence: "77", balances: trustline ? [{ asset_code: "USDC", asset_issuer: "GDHHEXA322ZRBIFZ6TGPKIOPROILDZEXNEALFMD26L4ZFHHCUHOLT24Z" }] : [{ asset_type: "native", balance: "10000" }] });
      }
      if (u.pathname.endsWith("me_custodial_accounts")) return Response.json([{ google_user_id: SUB, public_key: w.cust.publicKey, ...enc, funded_at: "2026-12-30T00:00:00Z" }]);
      return inner(url, init);
    };
    const h = createStarterPackHandler({ env: () => ({ ...w.ENV, ME_CUSTODY_KEY: key }), fetchImpl: fetchImpl as any, sleep: async () => {}, rateLimiter: createRateLimiter(100000) });
    const m = mockRes();
    await h({ method: "POST", headers: { cookie: "me_google=" + (await issueGoogleSession(w.ENV as any, SUB, Date.now())) }, body: {} }, m.res);
    expect(posts).toHaveLength(1);
    expect(m.statusCode).toBe(200);
    expect(w.sent).toHaveLength(1);
    expect(w.packs[0]).toMatchObject({ recipient: w.cust.publicKey, status: "sent" });
  });

  it("does not reserve a pack when the trustline cannot be added", async () => {
    const w = await world();
    const inner = w.fetchImpl;
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      const u = new URL(url);
      if (u.hostname === "horizon-testnet.stellar.org") return Response.json({ sequence: "77", balances: [{ asset_type: "native" }] });
      return inner(url, init);
    };
    const h = createStarterPackHandler({ env: () => w.ENV, fetchImpl: fetchImpl as any, sleep: async () => {}, rateLimiter: createRateLimiter(100000) });
    const m = mockRes();
    await h({ method: "POST", headers: { cookie: "me_google=" + (await issueGoogleSession(w.ENV as any, SUB, Date.now())) }, body: {} }, m.res);
    expect(m.statusCode).toBe(503);
    expect(w.packs).toHaveLength(0);
    expect(w.sent).toHaveLength(0);
  });
});
