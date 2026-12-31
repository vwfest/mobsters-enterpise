import { describe, expect, it } from "vitest";
import {
  CURRENT_KEY_VERSION,
  custodyConfigured,
  decryptSeed,
  encodeStrKey,
  encryptSeed,
  ensureCustodialAccount,
  generateTestnetKeypair,
  importSeedForSigning,
} from "../api/_lib/custody";
import { decodeStellarPublicKey, fromB64, toB64Url } from "../api/_lib/auth";
import { createGoogleHandler } from "../api/google";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";

const KEY = "custody-test-key-0123456789abcdef0123456789";
const ENV = { ME_CUSTODY_KEY: KEY };
const SUB = "11111111-2222-4333-8444-555555555555";
const SUB2 = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";

function flip(s: string, i: number) {
  const c = s[i] === "A" ? "B" : "A";
  return s.slice(0, i) + c + s.slice(i + 1);
}

describe("custody: keypairs and strkey", () => {
  it("generates valid G addresses that decode back", async () => {
    for (let i = 0; i < 20; i++) {
      const kp = await generateTestnetKeypair();
      expect(kp.publicKey).toMatch(/^G[A-Z2-7]{55}$/);
      expect(decodeStellarPublicKey(kp.publicKey)).not.toBeNull();
      expect(kp.seed.length).toBe(32);
    }
  });
  it("matches the known all-zero public key strkey", () => {
    expect(encodeStrKey(6 << 3, new Uint8Array(32))).toBe("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
  });
  it("imported seed signs and the public key verifies", async () => {
    const kp = await generateTestnetKeypair();
    const raw = decodeStellarPublicKey(kp.publicKey)!;
    const priv = await importSeedForSigning(kp.seed, raw);
    const msg = new TextEncoder().encode("hello");
    const sig = await crypto.subtle.sign("Ed25519", priv, msg);
    const vk = await crypto.subtle.importKey("raw", raw as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    expect(await crypto.subtle.verify("Ed25519", vk, sig, msg)).toBe(true);
  });
});

describe("custody: encryption", () => {
  it("round trips and uses a fresh IV each time", async () => {
    const kp = await generateTestnetKeypair();
    const a = (await encryptSeed(ENV, SUB, kp.seed))!;
    const b = (await encryptSeed(ENV, SUB, kp.seed))!;
    expect(a.iv).not.toBe(b.iv);
    expect(a.enc_secret).not.toBe(b.enc_secret);
    expect(a.key_version).toBe(CURRENT_KEY_VERSION);
    expect(Array.from((await decryptSeed(ENV, SUB, a))!)).toEqual(Array.from(kp.seed));
    expect(a.enc_secret).not.toContain(toB64Url(kp.seed));
  });
  it("rejects wrong AAD (another user's id), tampering, wrong key, wrong version", async () => {
    const kp = await generateTestnetKeypair();
    const a = (await encryptSeed(ENV, SUB, kp.seed))!;
    expect(await decryptSeed(ENV, SUB2, a)).toBeNull();
    expect(await decryptSeed(ENV, SUB, { ...a, enc_secret: flip(a.enc_secret, 5) })).toBeNull();
    expect(await decryptSeed(ENV, SUB, { ...a, iv: flip(a.iv, 3) })).toBeNull();
    expect(await decryptSeed({ ME_CUSTODY_KEY: KEY + "x" }, SUB, a)).toBeNull();
    expect(await decryptSeed(ENV, SUB, { ...a, key_version: 2 })).toBeNull();
    expect(await decryptSeed(ENV, SUB, { ...a, key_version: CURRENT_KEY_VERSION + 5 })).toBeNull();
  });
  it("supports rotation: old version decrypts with ME_CUSTODY_KEY_PREVIOUS", async () => {
    const kp = await generateTestnetKeypair();
    const old = (await encryptSeed(ENV, SUB, kp.seed, 1))!;
    const rotated = { ME_CUSTODY_KEY: "new-custody-key-0123456789abcdef0123456789", ME_CUSTODY_KEY_PREVIOUS: KEY };
    expect(Array.from((await decryptSeed(rotated, SUB, old, 2))!)).toEqual(Array.from(kp.seed));
    expect(await decryptSeed({ ME_CUSTODY_KEY: rotated.ME_CUSTODY_KEY }, SUB, old, 2)).toBeNull();
  });
  it("missing or short ME_CUSTODY_KEY disables custody (no fallback)", async () => {
    const kp = await generateTestnetKeypair();
    expect(custodyConfigured({})).toBe(false);
    expect(custodyConfigured({ ME_CUSTODY_KEY: "short" })).toBe(false);
    expect(await encryptSeed({}, SUB, kp.seed)).toBeNull();
    const a = (await encryptSeed(ENV, SUB, kp.seed))!;
    expect(await decryptSeed({}, SUB, a)).toBeNull();
  });
  it("FUZZ: random mutations of ciphertext/iv never decrypt and never throw", async () => {
    const kp = await generateTestnetKeypair();
    const a = (await encryptSeed(ENV, SUB, kp.seed))!;
    const alpha = "abcXYZ019-_";
    for (let i = 0; i < 500; i++) {
      const field = i % 2 ? "enc_secret" : "iv";
      const s = a[field];
      const idx = Math.floor(Math.random() * s.length);
      const m = s.slice(0, idx) + alpha[Math.floor(Math.random() * alpha.length)] + s.slice(idx + 1);
      const rec = { ...a, [field]: m };
      if (m !== s) expect(await decryptSeed(ENV, SUB, rec)).toBeNull();
    }
    for (let i = 0; i < 300; i++) {
      const rnd = () => { let s = ""; const n = Math.floor(Math.random() * 80); for (let j = 0; j < n; j++) s += alpha[Math.floor(Math.random() * alpha.length)]; return s; };
      const rec = { enc_secret: rnd(), iv: rnd(), key_version: [1, 0, -1, 1.5, "1", null][i % 6] };
      expect(await decryptSeed(ENV, i % 3 ? SUB : "bad", rec)).toBeNull();
    }
  });
});

function custodyDb() {
  const rows: Record<string, any>[] = [];
  const friendbot: string[] = [];
  let delay = 0;
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    if (u.hostname === "friendbot.stellar.org") {
      friendbot.push(u.searchParams.get("addr") ?? "");
      return new Response("{}", { status: 200 });
    }
    if (u.pathname.endsWith("/me_custodial_accounts")) {
      const method = init?.method ?? "GET";
      if (method === "GET") {
        const id = u.searchParams.get("google_user_id")?.replace("eq.", "");
        return Response.json(rows.filter((r) => r.google_user_id === id));
      }
      if (method === "POST") {
        const body = JSON.parse(String(init?.body));
        await new Promise((r) => setTimeout(r, delay));
        if (rows.some((r) => r.google_user_id === body.google_user_id)) return new Response("{}", { status: 409 });
        rows.push({ funded_at: null, ...body });
        return new Response(null, { status: 201 });
      }
      if (method === "PATCH") {
        const id = u.searchParams.get("google_user_id")?.replace("eq.", "");
        const hit = rows.filter((r) => r.google_user_id === id && !r.funded_at);
        for (const r of hit) Object.assign(r, JSON.parse(String(init?.body)));
        return Response.json(hit);
      }
    }
    return new Response("[]", { status: 404 });
  };
  return { rows, friendbot, fetchImpl, setDelay: (d: number) => { delay = d; } };
}
const CFG = { url: SB, serviceKey: "svc" };

describe("custody: provisioning", () => {
  it("creates once, funds via Friendbot, stores only ciphertext", async () => {
    const db = custodyDb();
    const r = await ensureCustodialAccount(db.fetchImpl as any, CFG, ENV, SUB, Date.now());
    expect(r).toEqual({ ok: true, created: true, funded: true });
    expect(db.rows).toHaveLength(1);
    expect(db.friendbot).toHaveLength(1);
    const again = await ensureCustodialAccount(db.fetchImpl as any, CFG, ENV, SUB, Date.now());
    expect(again).toEqual({ ok: true, created: false, funded: true });
    expect(db.rows).toHaveLength(1);
    expect(db.friendbot).toHaveLength(1);
    const seed = await decryptSeed(ENV, SUB, db.rows[0] as any);
    expect(seed).not.toBeNull();
    expect(JSON.stringify(db.rows)).not.toContain(toB64Url(seed!));
    expect(db.rows[0].network).toBe("testnet");
  });
  it("concurrent first sign-ins store exactly one keypair", async () => {
    const db = custodyDb();
    db.setDelay(5);
    const res = await Promise.all(Array.from({ length: 25 }, () => ensureCustodialAccount(db.fetchImpl as any, CFG, ENV, SUB, Date.now())));
    expect(res.every((r) => r.ok)).toBe(true);
    expect(db.rows).toHaveLength(1);
    expect(res.filter((r) => r.ok && r.created)).toHaveLength(1);
  });
  it("refuses without ME_CUSTODY_KEY and for invalid user ids", async () => {
    const db = custodyDb();
    expect(await ensureCustodialAccount(db.fetchImpl as any, CFG, {}, SUB, Date.now())).toEqual({ ok: false, reason: "not_configured" });
    expect(await ensureCustodialAccount(db.fetchImpl as any, CFG, ENV, "nope", Date.now())).toEqual({ ok: false, reason: "invalid_user" });
    expect(db.rows).toHaveLength(0);
    expect(db.friendbot).toHaveLength(0);
  });
  it("retries funding later if Friendbot failed", async () => {
    const db = custodyDb();
    let fail = true;
    const f = async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://friendbot.stellar.org") && fail) return new Response("busy", { status: 503 });
      return db.fetchImpl(url, init);
    };
    const r1 = await ensureCustodialAccount(f as any, CFG, ENV, SUB, Date.now());
    expect(r1).toEqual({ ok: true, created: true, funded: false });
    fail = false;
    const r2 = await ensureCustodialAccount(f as any, CFG, ENV, SUB, Date.now());
    expect(r2).toEqual({ ok: true, created: false, funded: true });
  });
});

// Google sign-in integration
async function makeKey() {
  const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const j = await crypto.subtle.exportKey("jwk", kp.publicKey);
  return { priv: kp.privateKey, jwk: { kty: "EC", crv: "P-256", alg: "ES256", kid: "k1", x: j.x, y: j.y } };
}
function b64url(b: Uint8Array) { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
async function jwt(k: Awaited<ReturnType<typeof makeKey>>, claims: Record<string, unknown>) {
  const te = new TextEncoder();
  const h = b64url(te.encode(JSON.stringify({ alg: "ES256", kid: "k1" })));
  const p = b64url(te.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.priv, te.encode(h + "." + p)));
  return h + "." + p + "." + b64url(sig);
}
function mockRes() {
  let statusCode = 200; let body: any = null; const headers: Record<string, string | string[]> = {};
  const res: ApiResponse = { setHeader(n, v) { headers[n.toLowerCase()] = v; }, status(c) { statusCode = c; return res; }, json(p) { body = p; }, end() {} };
  return { res, get statusCode() { return statusCode; }, get body() { return body; } };
}

describe("custody: Google sign-in hook", () => {
  const claims = () => ({ sub: SUB, iss: SB + "/auth/v1", aud: "authenticated", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 600, app_metadata: { provider: "google" } });
  function fullDb() {
    const c = custodyDb();
    const f = async (url: string, init?: RequestInit) => {
      if (url.includes("/me_usernames")) return Response.json([]);
      return c.fetchImpl(url, init);
    };
    return { c, f };
  }
  const env = () => ({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", SUPABASE_ANON_KEY: "anon" });
  it("provisions on verified Google sign-in and never returns address or secret", async () => {
    const k = await makeKey();
    const { c, f } = fullDb();
    const h = createGoogleHandler({ env, fetchImpl: f as any, rateLimiter: createRateLimiter(), jwks: async () => [k.jwk], custodyEnv: () => ENV });
    const m = mockRes();
    await h({ method: "POST", body: { action: "exchange", access_token: await jwt(k, claims()) } }, m.res);
    expect(m.statusCode).toBe(200);
    expect(m.body.custodial).toBe("ready");
    expect(c.rows).toHaveLength(1);
    const out = JSON.stringify(m.body);
    expect(out).not.toContain(c.rows[0].public_key);
    expect(out).not.toMatch(/[GS][A-Z2-7]{55}/);
    expect(out).not.toContain(c.rows[0].enc_secret);
  });
  it("does not provision on a forged token, and sign-in still works without ME_CUSTODY_KEY", async () => {
    const k = await makeKey();
    const other = await makeKey();
    const { c, f } = fullDb();
    const h = createGoogleHandler({ env, fetchImpl: f as any, rateLimiter: createRateLimiter(), jwks: async () => [k.jwk], custodyEnv: () => ENV });
    const bad = mockRes();
    await h({ method: "POST", body: { action: "exchange", access_token: await jwt(other, claims()) } }, bad.res);
    expect(bad.statusCode).toBe(401);
    expect(c.rows).toHaveLength(0);
    const h2 = createGoogleHandler({ env, fetchImpl: f as any, rateLimiter: createRateLimiter(), jwks: async () => [k.jwk], custodyEnv: () => ({}) });
    const m = mockRes();
    await h2({ method: "POST", body: { action: "exchange", access_token: await jwt(k, claims()) } }, m.res);
    expect(m.statusCode).toBe(200);
    expect(m.body.custodial).toBe("unavailable");
    expect(c.rows).toHaveLength(0);
  });
  it("STRESS: 200 concurrent sign-ins across 20 users create exactly 20 accounts", async () => {
    const k = await makeKey();
    const { c, f } = fullDb();
    c.setDelay(2);
    const h = createGoogleHandler({ env, fetchImpl: f as any, rateLimiter: createRateLimiter(100000), jwks: async () => [k.jwk], custodyEnv: () => ENV });
    const tokens = await Promise.all(Array.from({ length: 20 }, (_, i) => jwt(k, { ...claims(), sub: "00000000-0000-4000-8000-" + String(i).padStart(12, "0") })));
    const codes = await Promise.all(Array.from({ length: 200 }, async (_, i) => {
      const m = mockRes();
      await h({ method: "POST", headers: { "x-forwarded-for": "10.1." + (i % 200) + ".1" }, body: { action: "exchange", access_token: tokens[i % 20] } }, m.res);
      return m.statusCode;
    }));
    expect(codes.every((s) => s === 200)).toBe(true);
    expect(c.rows).toHaveLength(20);
    for (const r of c.rows) expect(await decryptSeed(ENV, r.google_user_id, r as any)).not.toBeNull();
  });
});
void fromB64;
