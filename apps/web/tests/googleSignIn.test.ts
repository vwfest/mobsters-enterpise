import { beforeEach, describe, expect, it } from "vitest";
import { clearJwksCache, issueGoogleSession, parseJwt, readGoogleSession, verifySupabaseJwt, type Jwk } from "../api/_lib/googleJwt";
import { createGoogleHandler } from "../api/google";
import { createUsernameHandler } from "../api/username";
import { createRateLimiter, type ApiRequest, type ApiResponse } from "../api/_lib/supabase";
import { deriveKey, issueSessionToken } from "../api/_lib/auth";

const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";
const ENV = () => ({ SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "test_service_role_key_placeholder_for_tests", SUPABASE_ANON_KEY: "anon_public_placeholder" });
const T0 = Date.parse("2026-12-30T16:00:00.000Z");
const te = new TextEncoder();

function b64url(b: Uint8Array) { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }

interface Key { kid: string; priv: CryptoKey; jwk: Jwk }
async function makeKey(kid: string): Promise<Key> {
  const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const j = await crypto.subtle.exportKey("jwk", kp.publicKey);
  return { kid, priv: kp.privateKey, jwk: { kty: "EC", crv: "P-256", alg: "ES256", kid, x: j.x, y: j.y, use: "sig" } };
}
async function jwt(k: Key, claims: Record<string, unknown>, header: Record<string, unknown> = {}) {
  const h = b64url(te.encode(JSON.stringify({ alg: "ES256", typ: "JWT", kid: k.kid, ...header })));
  const p = b64url(te.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.priv, te.encode(h + "." + p)));
  return h + "." + p + "." + b64url(sig);
}
const SUB = "11111111-2222-4333-8444-555555555555";
const SUB2 = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
function goodClaims(over: Record<string, unknown> = {}) {
  return { sub: SUB, iss: SB + "/auth/v1", aud: "authenticated", role: "authenticated", exp: Math.floor(T0 / 1000) + 3600, app_metadata: { provider: "google" }, email: "hidden@example.com", ...over };
}

function mockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res: ApiResponse = {
    setHeader(n, v) { headers[n.toLowerCase()] = v; },
    status(c) { statusCode = c; return res; },
    json(p) { body = p; },
    end(c?: string) { body = c ? JSON.parse(c) : null; },
  };
  return { res, get statusCode() { return statusCode; }, get headers() { return headers; }, get body() { return body as Record<string, any>; } };
}

function fakeDb() {
  const rows: Record<string, any>[] = [];
  let uid = 0;
  const json = (r: unknown, s = 200) => new Response(JSON.stringify(r), { status: s });
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    if (u.pathname === "/auth/v1/token") {
      const b = JSON.parse(String(init?.body));
      if (b.auth_code === "goodcode123" && typeof b.code_verifier === "string") return json({ access_token: tokenForExchange });
      return json({ error: "bad" }, 400);
    }
    const q = u.searchParams;
    const eq = (k: string) => q.get(k)?.replace(/^eq\./, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (method === "GET") {
      let out = rows;
      for (const col of ["google_user_id", "wallet_address", "username_key", "player_uid"]) if (q.get(col)) out = out.filter((r) => r[col] === eq(col));
      return json(out);
    }
    if (method === "POST") {
      if (rows.some((r) => r.username_key === body.username_key || (body.google_user_id && r.google_user_id === body.google_user_id) || (body.wallet_address && r.wallet_address === body.wallet_address))) return json({}, 409);
      rows.push({ player_uid: "uid" + ++uid, wallet_address: null, google_user_id: null, ...body });
      return json(null, 201);
    }
    if (method === "PATCH") {
      const hit = rows.filter((r) => {
        if (q.get("player_uid") && r.player_uid !== eq("player_uid")) return false;
        if (q.get("google_user_id") === "is.null" && r.google_user_id) return false;
        if (q.get("wallet_address") === "is.null" && r.wallet_address) return false;
        return true;
      });
      if (body.google_user_id && rows.some((r) => r.google_user_id === body.google_user_id)) return json({}, 409);
      if (body.wallet_address && rows.some((r) => r.wallet_address === body.wallet_address)) return json({}, 409);
      for (const r of hit) Object.assign(r, body);
      return json(hit);
    }
    return json([], 404);
  };
  return { rows, fetchImpl };
}
let tokenForExchange = "";

let k1: Key;
beforeEach(async () => { clearJwksCache(); if (!k1) k1 = await makeKey("k1"); });

describe("JWT parsing and verification", () => {
  const opts = () => ({ supabaseUrl: SB, jwks: async () => [k1.jwk], nowMs: T0 });
  it("accepts a valid ES256 Google token", async () => {
    const c = await verifySupabaseJwt(await jwt(k1, goodClaims()), opts());
    expect(c?.sub).toBe(SUB);
    expect(c?.provider).toBe("google");
  });
  it("rejects expired, wrong issuer, wrong audience, wrong role, anonymous, bad sub", async () => {
    const now = Math.floor(T0 / 1000);
    for (const over of [{ exp: now - 1 }, { iss: "https://evil.supabase.co/auth/v1" }, { aud: "anon" }, { role: "service_role" }, { is_anonymous: true }, { sub: "not-a-uuid" }, { exp: "soon" }]) {
      expect(await verifySupabaseJwt(await jwt(k1, goodClaims(over)), opts()), JSON.stringify(over)).toBeNull();
    }
  });
  it("rejects alg=none, HS256 confusion, missing signature, and malformed tokens", async () => {
    const p = b64url(te.encode(JSON.stringify(goodClaims())));
    const none = b64url(te.encode(JSON.stringify({ alg: "none", kid: "k1" }))) + "." + p + ".";
    const hs = b64url(te.encode(JSON.stringify({ alg: "HS256", kid: "k1" }))) + "." + p + "." + b64url(new Uint8Array(32));
    for (const t of [none, hs, "", "a.b", "a.b.c.d", null, 5, "x".repeat(9000), "..", (await jwt(k1, goodClaims())).split(".").slice(0, 2).join(".")]) {
      expect(parseJwt(t)).toBeNull();
      expect(await verifySupabaseJwt(t, opts())).toBeNull();
    }
  });
  it("rejects forged signatures and tampered payloads", async () => {
    const other = await makeKey("k1");
    expect(await verifySupabaseJwt(await jwt(other, goodClaims()), opts())).toBeNull();
    const t = await jwt(k1, goodClaims());
    const [h, , s] = t.split(".");
    const tampered = h + "." + b64url(te.encode(JSON.stringify(goodClaims({ sub: SUB2 })))) + "." + s;
    expect(await verifySupabaseJwt(tampered, opts())).toBeNull();
  });
  it("supports key rotation: unknown kid triggers refresh; retired key fails", async () => {
    const k2 = await makeKey("k2");
    const t2 = await jwt(k2, goodClaims());
    expect(await verifySupabaseJwt(t2, { ...opts(), refreshJwks: async () => [k1.jwk, k2.jwk] })).not.toBeNull();
    expect(await verifySupabaseJwt(t2, { ...opts(), refreshJwks: async () => [k1.jwk] })).toBeNull();
  });
  it("FUZZ: random and mutated tokens never throw and never verify", async () => {
    const base = await jwt(k1, goodClaims());
    for (let i = 0; i < 400; i++) {
      const chars = base.split("");
      const idx = Math.floor(Math.random() * chars.length);
      chars[idx] = "abcXYZ019-_."[(i + idx) % 12];
      const m = chars.join("");
      const dec = (t: string) => t.split(".").map((p) => { try { return atob(p.replace(/-/g, "+").replace(/_/g, "/")); } catch { return "!" + p; } }).join("|");
      // Non-canonical base64 can decode to identical bytes; only a real byte change must fail.
      if (m !== base && dec(m) !== dec(base)) expect(await verifySupabaseJwt(m, opts())).toBeNull();
    }
    const alphabet = "abcXYZ019-_.=";
    for (let i = 0; i < 400; i++) {
      let s = "";
      const len = Math.floor(Math.random() * 200);
      for (let j = 0; j < len; j++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
      expect(await verifySupabaseJwt(s, opts())).toBeNull();
    }
  });
});

describe("Google session cookie", () => {
  it("round trips, rejects tampering, expiry, and wallet-session tokens", async () => {
    const tok = (await issueGoogleSession(ENV(), SUB, T0))!;
    const req = (c: string): ApiRequest => ({ headers: { cookie: "me_google=" + c } });
    expect(await readGoogleSession(req(tok), ENV(), T0)).toBe(SUB);
    expect(await readGoogleSession(req(tok), ENV(), T0 + 8 * 86400_000)).toBeNull();
    expect(await readGoogleSession(req(tok.slice(0, -2) + "zz"), ENV(), T0)).toBeNull();
    const walletTok = await issueSessionToken((await deriveKey(ENV(), "session-v1"))!, "GBQRWBE4F3LI4E4WQGKA6GGKGVCPNVJ7NXNQXMPGSCHRH57IL3TT76DK", T0);
    expect(await readGoogleSession(req(walletTok), ENV(), T0)).toBeNull();
  });
});

async function googleCookie(sub = SUB) { return "me_google=" + (await issueGoogleSession(ENV(), sub, T0)); }
async function walletCookie(w: string) { return "me_session=" + (await issueSessionToken((await deriveKey(ENV(), "session-v1"))!, w, T0)); }
const W1 = "GBQRWBE4F3LI4E4WQGKA6GGKGVCPNVJ7NXNQXMPGSCHRH57IL3TT76DK";

async function claim(db: ReturnType<typeof fakeDb>, cookie: string, username: string) {
  const h = createUsernameHandler({ env: ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter() });
  const m = mockRes();
  await h({ method: "POST", headers: { cookie }, body: { username } }, m.res);
  return m;
}
async function link(db: ReturnType<typeof fakeDb>, cookie: string) {
  const h = createGoogleHandler({ env: ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter(), jwks: async () => [k1.jwk] });
  const m = mockRes();
  await h({ method: "POST", headers: { cookie }, body: { action: "link" } }, m.res);
  return m;
}

describe("/api/google", () => {
  it("exchanges a PKCE code, verifies the JWT, sets an HttpOnly cookie, never returns email", async () => {
    const db = fakeDb();
    tokenForExchange = await jwt(k1, goodClaims());
    const h = createGoogleHandler({ env: ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter(), jwks: async () => [k1.jwk] });
    const m = mockRes();
    await h({ method: "POST", body: { action: "exchange_code", code: "goodcode123", code_verifier: "v".repeat(64) } }, m.res);
    expect(m.statusCode).toBe(200);
    expect(m.body.signed_in).toBe(true);
    expect(m.headers["set-cookie"]).toMatch(/me_google=g1\..*HttpOnly/);
    expect(JSON.stringify(m.body)).not.toContain("example.com");
    const bad = mockRes();
    await h({ method: "POST", body: { action: "exchange_code", code: "wrongcode1", code_verifier: "v".repeat(64) } }, bad.res);
    expect(bad.statusCode).toBe(401);
  });
  it("rejects tokens from non-Google providers and forged tokens", async () => {
    const db = fakeDb();
    const h = createGoogleHandler({ env: ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter(), jwks: async () => [k1.jwk] });
    const m = mockRes();
    await h({ method: "POST", body: { action: "exchange", access_token: await jwt(k1, goodClaims({ app_metadata: { provider: "email" } })) } }, m.res);
    expect(m.statusCode).toBe(401);
    const other = await makeKey("k1");
    const f = mockRes();
    await h({ method: "POST", body: { action: "exchange", access_token: await jwt(other, goodClaims()) } }, f.res);
    expect(f.statusCode).toBe(401);
  });
  it("Google-only players can claim a username; unauthenticated claims are rejected", async () => {
    const db = fakeDb();
    expect((await claim(db, "", "GoogleKid")).statusCode).toBe(401);
    const m = await claim(db, await googleCookie(), "GoogleKid");
    expect(m.statusCode).toBe(200);
    expect(db.rows[0].google_user_id).toBe(SUB);
    expect((await claim(db, await googleCookie(), "OtherName")).statusCode).toBe(409);
    expect((await claim(db, await googleCookie(SUB2), "googlekid")).statusCode).toBe(409); // taken, case-insensitive
  });
  it("links Google to a wallet username one-to-one and blocks takeover and double links", async () => {
    const db = fakeDb();
    db.rows.push({ player_uid: "w1", wallet_address: W1, google_user_id: null, username: "WalletGuy", username_key: "walletguy" });
    expect((await link(db, await googleCookie())).statusCode).toBe(401); // no wallet session
    const ok = await link(db, (await googleCookie()) + "; " + (await walletCookie(W1)));
    expect(ok.statusCode).toBe(200);
    expect(db.rows[0].google_user_id).toBe(SUB);
    // another Google account cannot take over the linked wallet
    const steal = await link(db, (await googleCookie(SUB2)) + "; " + (await walletCookie(W1)));
    expect(steal.statusCode).toBe(409);
    expect(db.rows[0].google_user_id).toBe(SUB);
  });
  it("refuses to merge when both Google and wallet already own different usernames", async () => {
    const db = fakeDb();
    db.rows.push({ player_uid: "w1", wallet_address: W1, google_user_id: null, username: "WalletGuy", username_key: "walletguy" });
    db.rows.push({ player_uid: "g1", wallet_address: null, google_user_id: SUB, username: "GoogleKid", username_key: "googlekid" });
    const r = await link(db, (await googleCookie()) + "; " + (await walletCookie(W1)));
    expect(r.statusCode).toBe(409);
    expect(db.rows).toHaveLength(2);
  });
  it("links a Google-only username to a wallet that has none", async () => {
    const db = fakeDb();
    db.rows.push({ player_uid: "g1", wallet_address: null, google_user_id: SUB, username: "GoogleKid", username_key: "googlekid" });
    const r = await link(db, (await googleCookie()) + "; " + (await walletCookie(W1)));
    expect(r.statusCode).toBe(200);
    expect(db.rows[0].wallet_address).toBe(W1);
  });
  it("linking race: concurrent links of two Google accounts to one wallet yield one winner", async () => {
    const db = fakeDb();
    db.rows.push({ player_uid: "w1", wallet_address: W1, google_user_id: null, username: "WalletGuy", username_key: "walletguy" });
    const wc = await walletCookie(W1);
    const results = await Promise.all([SUB, SUB2].map(async (sub) => (await link(db, (await googleCookie(sub)) + "; " + wc)).statusCode));
    expect(results.filter((s) => s === 200)).toHaveLength(1);
    expect([SUB, SUB2]).toContain(db.rows[0].google_user_id);
  });
  it("blocks cross-site posts", async () => {
    const db = fakeDb();
    const h = createGoogleHandler({ env: ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter() });
    const m = mockRes();
    await h({ method: "POST", headers: { origin: "https://evil.example" }, body: { action: "link" } }, m.res);
    expect(m.statusCode).toBe(403);
  });
  it("STRESS: 500 concurrent Google session reads and username claims stay consistent", async () => {
    const db = fakeDb();
    const h = createGoogleHandler({ env: ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter(100000) });
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < 500; i++) {
      jobs.push((async () => {
        const m = mockRes();
        await h({ method: "GET", headers: { cookie: await googleCookie(), "x-forwarded-for": "10.9." + (i % 250) + ".2" } }, m.res);
        expect(m.statusCode).toBe(200);
        expect(m.body.signed_in).toBe(true);
      })());
    }
    const uh = createUsernameHandler({ env: ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: createRateLimiter(100000) });
    for (let i = 0; i < 50; i++) {
      jobs.push((async () => {
        const sub = "00000000-0000-4000-8000-" + String(i).padStart(12, "0");
        const m = mockRes();
        await uh({ method: "POST", headers: { cookie: await googleCookie(sub), "x-forwarded-for": "10.8." + i + ".2" }, body: { username: "Racer" + (i % 10) } }, m.res);
      })());
    }
    await Promise.all(jobs);
    const names = db.rows.map((r) => r.username_key);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBe(10);
  });
});
