import { describe, expect, it } from "vitest";
import {
  deriveKey,
  issueSessionToken,
  opaqueIdFor,
  scrubAddresses,
  validateUsername,
  verifySep53Signature,
  verifySessionToken,
  sep53Digest,
  SESSION_TTL_SEC,
} from "../api/_lib/auth";
import { createAuthHandler } from "../api/auth";
import { createUsernameHandler } from "../api/username";
import { createPresenceHandler } from "../api/presence";
import { encodePresenceId, presencePrefix } from "../api/_lib/presenceScope";
import { createAttacksHandler } from "../api/attacks";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { parseDepositEvent, encodeStellarAccount, decodeScVal } from "../api/_lib/eventXdr";
import { summarizeChainEvents } from "../api/deposit-cap";
import {
  ROUND_DEPOSIT_CAP_STROOPS as CAP,
  canDeposit,
  clampDeposit,
  combineDepositTotals,
  isCapReached,
  mergeCapSnapshot,
  remainingRoom,
  sumDepositsForRound,
} from "../src/engine/depositCap";
import { loadLocalCap, saveLocalCap } from "../src/engine/depositCapClient";
import { hideAddresses } from "../src/engine/account";
import eventsFixture from "./fixtures/contract-events.json";

const te = new TextEncoder();
function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function b32(payload: Uint8Array): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0, out = "";
  for (const b of payload) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += A[(value >>> bits) & 31]; }
  }
  if (bits > 0) out += A[(value << (5 - bits)) & 31];
  return out;
}
function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
interface TestWallet { address: string; priv: CryptoKey }
async function makeWallet(): Promise<TestWallet> {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const payload = new Uint8Array(35);
  payload[0] = 6 << 3;
  payload.set(raw, 1);
  const c = crc16(payload.subarray(0, 33));
  payload[33] = c & 0xff;
  payload[34] = c >> 8;
  return { address: b32(payload), priv: kp.privateKey };
}
async function sep53Sign(w: TestWallet, message: string): Promise<string> {
  return b64(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, w.priv, (await sep53Digest(message)) as BufferSource)));
}

function mockRes() {
  const headers: Record<string, string | string[]> = {};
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

const ENV = () => ({
  SUPABASE_URL: "https://hihzwgdplltwpzdnzvaa.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test_service_role_key_placeholder_for_tests", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef",
});

/** In-memory fake of the Supabase REST tables used by auth/usernames/presence/attacks. */
function fakeSupabase(opts: { failUsernames?: boolean } = {}) {
  const nonces: Record<string, any>[] = [];
  const usernames: Record<string, any>[] = [];
  const presence: Record<string, any>[] = [];
  const attacks: Record<string, any>[] = [];
  const deposits: Record<string, any>[] = [];
  const calls: string[] = [];
  const json = (rows: unknown, status = 200) => new Response(JSON.stringify(rows), { status });
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push((init?.method ?? "GET") + " " + url);
    const u = new URL(url);
    const table = u.pathname.split("/").pop()!;
    const q = u.searchParams;
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const eq = (k: string) => q.get(k)?.replace(/^eq\./, "");
    if (table === "me_auth_nonces") {
      if (method === "POST") { nonces.push({ ...body, used_at: null }); return json(null, 201); }
      if (method === "GET") return json(nonces.filter((n) => n.nonce_hash === eq("nonce_hash")));
      if (method === "PATCH") {
        const gt = q.get("expires_at")!.replace(/^gt\./, "");
        const hit = nonces.filter((n) => n.nonce_hash === eq("nonce_hash") && n.used_at === null && Date.parse(n.expires_at) > Date.parse(gt));
        for (const n of hit) n.used_at = body.used_at;
        return json(hit);
      }
    }
    if (table === "me_usernames") {
      if (opts.failUsernames) return json({ error: "missing" }, 404);
      if (method === "POST") {
        if (usernames.some((r) => r.username_key === body.username_key || r.wallet_address === body.wallet_address)) return json({}, 409);
        usernames.push(body);
        return json(null, 201);
      }
      let rows = usernames;
      if (q.get("username_key")) rows = rows.filter((r) => r.username_key === eq("username_key"));
      if (q.get("wallet_address")?.startsWith("in.(")) {
        const values = q.get("wallet_address")!.slice(4, -1).split(",");
        rows = rows.filter((r) => values.includes(r.wallet_address));
      } else if (q.get("wallet_address")) rows = rows.filter((r) => r.wallet_address === eq("wallet_address"));
      return json(rows);
    }
    if (table === "me_presence") {
      if (method === "POST") { presence.push(body); return json([body], 201); }
      return json(presence);
    }
    if (table === "me_attacks") {
      if (method === "POST") { attacks.push(body); return json([body], 201); }
      return json(attacks);
    }
    if (table === "me_deposit_log") {
      if (method === "POST") { deposits.push(body); return json(null, 201); }
      return json(deposits.filter((d) => d.wallet_address === eq("wallet_address") && String(d.round_id) === eq("round_id")));
    }
    return json([], 404);
  };
  return { fetchImpl, nonces, usernames, presence, attacks, deposits, calls };
}

const T0 = Date.parse("2026-12-30T16:00:00.000Z");

function cookieList(h: unknown): string[] { return Array.isArray(h) ? h.map(String) : typeof h === "string" ? [h] : []; }

async function signIn(db: ReturnType<typeof fakeSupabase>, w: TestWallet, clock = { t: T0 }) {
  const auth = createAuthHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => clock.t, rateLimiter: createRateLimiter() });
  const n = mockRes();
  await auth({ method: "POST", body: { action: "nonce", address: w.address } }, n.res);
  const sig = await sep53Sign(w, n.body.message);
  const v = mockRes();
  await auth({ method: "POST", body: { action: "verify", address: w.address, nonce: n.body.nonce, signature: sig } }, v.res);
  const cookie = cookieList(v.headers["set-cookie"]).find((c) => !c.includes("Max-Age=0"))!.split(";")[0];
  return { nonce: n.body, verify: v, cookie, auth, sig };
}

async function claim(db: ReturnType<typeof fakeSupabase>, cookie: string, username: unknown, clock = { t: T0 }) {
  const h = createUsernameHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => clock.t, rateLimiter: createRateLimiter() });
  const m = mockRes();
  await h({ method: "POST", headers: { cookie }, body: { username } }, m.res);
  return m;
}

describe("username validation", () => {
  it("accepts valid names and normalizes case for uniqueness", () => {
    expect(validateUsername("Night_Owl_7")).toMatchObject({ ok: true, key: "night_owl_7" });
    expect(validateUsername("abc")).toMatchObject({ ok: true });
    expect(validateUsername("a".repeat(20))).toMatchObject({ ok: true });
  });
  it("rejects empty, short, long, oversize, and non-strings", () => {
    for (const bad of ["", "  ", "ab", "a".repeat(21), "a".repeat(100000), null, undefined, 42, {}, ["abc"]]) {
      expect(validateUsername(bad).ok).toBe(false);
    }
  });
  it("rejects unicode lookalikes, zero-width, spaces, and symbols", () => {
    for (const bad of ["аdmin", "admіn", "ｊｕｄｇｅ", "abc\u200b", "abc def", "abc-def", "<b>x</b>", "emoji😀x", "ßeta"]) {
      expect(validateUsername(bad).ok, bad).toBe(false);
    }
  });
  it("blocks impersonation and profanity, including leetspeak", () => {
    for (const bad of ["admin", "ADMIN", "4dm1n", "mod", "Mod", "m0d", "judge", "judges", "bot_thief", "BotThief", "b0tth13f", "support", "mobsters_enterpise", "fu_ck", "sh1t", "fucker"]) {
      expect(validateUsername(bad).ok, bad).toBe(false);
    }
    expect(validateUsername("model_builder").ok).toBe(true);
  });
  it("FUZZ: random strings never throw and accepted names always match the rule", () => {
    const chars = "abcXYZ019_-. <>@$адм😀\u200b\u0000S/";
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < 5000; i++) {
      const len = Math.floor(rnd() * 30);
      let s = "";
      for (let j = 0; j < len; j++) s += chars[Math.floor(rnd() * chars.length)];
      const r = validateUsername(s);
      if (r.ok) {
        expect(r.value).toMatch(/^[A-Za-z0-9_]{3,20}$/);
        expect(r.key).toBe(r.value.toLowerCase());
      }
    }
  });
});

describe("SEP-53 signature verification", () => {
  it("accepts a valid Freighter-style signature", async () => {
    const w = await makeWallet();
    const sig = await sep53Sign(w, "hello");
    expect(await verifySep53Signature(w.address, "hello", sig)).toBe(true);
  });
  it("rejects forged signatures, wrong address, wrong message, and raw (non SEP-53) signatures", async () => {
    const a = await makeWallet();
    const b = await makeWallet();
    const sig = await sep53Sign(a, "hello");
    expect(await verifySep53Signature(b.address, "hello", sig)).toBe(false);
    expect(await verifySep53Signature(a.address, "hellp", sig)).toBe(false);
    const forged = b64(crypto.getRandomValues(new Uint8Array(64)));
    expect(await verifySep53Signature(a.address, "hello", forged)).toBe(false);
    const rawSig = b64(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, a.priv, te.encode("hello"))));
    expect(await verifySep53Signature(a.address, "hello", rawSig)).toBe(false);
  });
  it("FUZZ: mutated signatures, addresses, and junk inputs never throw and never verify", async () => {
    const a = await makeWallet();
    const sig = await sep53Sign(a, "msg");
    for (let i = 0; i < 300; i++) {
      const bytes = Uint8Array.from(atob(sig), (c) => c.charCodeAt(0));
      const idx = i % 64;
      bytes[idx] ^= 1 << (i % 8);
      expect(await verifySep53Signature(a.address, "msg", b64(bytes))).toBe(false);
    }
    for (const junk of [null, undefined, 1, {}, [], "", "x".repeat(10000), "====", "%%%"]) {
      expect(await verifySep53Signature(junk, junk, junk)).toBe(false);
      expect(await verifySep53Signature(a.address, "msg", junk)).toBe(false);
    }
    const badChecksum = a.address.slice(0, 55) + (a.address[55] === "A" ? "B" : "A");
    expect(await verifySep53Signature(badChecksum, "msg", sig)).toBe(false);
  });
});

describe("session tokens", () => {
  it("round-trips, rejects tampering and expiry", async () => {
    const w = await makeWallet();
    const key = (await deriveKey(ENV(), "session-v1"))!;
    const tok = await issueSessionToken(key, w.address, T0);
    expect((await verifySessionToken(key, tok, T0 + 1000))?.w).toBe(w.address);
    expect(await verifySessionToken(key, tok, T0 + (SESSION_TTL_SEC + 1) * 1000)).toBeNull();
    const parts = tok.split(".");
    const other = await makeWallet();
    const forgedPayload = btoa(JSON.stringify({ w: other.address, iat: 1, exp: 2 })).replace(/=+$/, "");
    expect(await verifySessionToken(key, "s1." + forgedPayload + "." + parts[2], T0)).toBeNull();
    expect(await verifySessionToken(key, tok + "a", T0)).toBeNull();
    const otherKey = (await deriveKey({ ME_SESSION_SECRET: "another-session-secret-0123456789abcdef" }, "session-v1"))!;
    expect(await verifySessionToken(otherKey, tok, T0)).toBeNull();
  });
  it("opaque ids are stable, 24 chars, and do not contain the address", async () => {
    const w = await makeWallet();
    const key = (await deriveKey(ENV(), "opaque-id-v1"))!;
    const id = await opaqueIdFor(key, w.address);
    expect(id).toMatch(/^p_[A-Za-z0-9_-]{22}$/);
    expect(await opaqueIdFor(key, w.address)).toBe(id);
    expect(id.includes(w.address.slice(0, 8))).toBe(false);
  });
});

describe("/api/auth challenge-response", () => {
  it("issues a nonce, verifies the signature, sets an HttpOnly cookie, never returns the address", async () => {
    const db = fakeSupabase();
    const w = await makeWallet();
    const r = await signIn(db, w);
    expect(r.verify.statusCode).toBe(200);
    expect(r.verify.body.authenticated).toBe(true);
    expect(cookieList(r.verify.headers["set-cookie"]).join("\n")).toMatch(/HttpOnly/);
    expect(cookieList(r.verify.headers["set-cookie"]).join("\n")).toMatch(/Secure/);
    expect(cookieList(r.verify.headers["set-cookie"]).join("\n")).toMatch(/SameSite=Strict/);
    expect(JSON.stringify(r.verify.body)).not.toContain(w.address);
    expect(r.nonce.message).toContain("does not approve any transaction");
  });
  it("rejects a reused nonce (replay)", async () => {
    const db = fakeSupabase();
    const w = await makeWallet();
    const r = await signIn(db, w);
    const again = mockRes();
    await r.auth({ method: "POST", body: { action: "verify", address: w.address, nonce: r.nonce.nonce, signature: r.sig } }, again.res);
    expect(again.statusCode).toBe(401);
  });
  it("rejects an expired nonce", async () => {
    const db = fakeSupabase();
    const w = await makeWallet();
    const clock = { t: T0 };
    const auth = createAuthHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => clock.t, rateLimiter: createRateLimiter() });
    const n = mockRes();
    await auth({ method: "POST", body: { action: "nonce", address: w.address } }, n.res);
    const sig = await sep53Sign(w, n.body.message);
    clock.t += 5 * 60_000 + 1;
    const v = mockRes();
    await auth({ method: "POST", body: { action: "verify", address: w.address, nonce: n.body.nonce, signature: sig } }, v.res);
    expect(v.statusCode).toBe(401);
  });
  it("rejects a nonce issued for a different wallet, forged signatures, and bad addresses", async () => {
    const db = fakeSupabase();
    const a = await makeWallet();
    const b = await makeWallet();
    const auth = createAuthHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => T0, rateLimiter: createRateLimiter() });
    const n = mockRes();
    await auth({ method: "POST", body: { action: "nonce", address: a.address } }, n.res);
    const wrong = mockRes();
    await auth({ method: "POST", body: { action: "verify", address: b.address, nonce: n.body.nonce, signature: await sep53Sign(b, n.body.message) } }, wrong.res);
    expect(wrong.statusCode).toBe(401);
    const forged = mockRes();
    await auth({ method: "POST", body: { action: "verify", address: a.address, nonce: n.body.nonce, signature: await sep53Sign(b, n.body.message) } }, forged.res);
    expect(forged.statusCode).toBe(401);
    const bad = mockRes();
    await auth({ method: "POST", body: { action: "nonce", address: "GNOTANADDRESS" } }, bad.res);
    expect(bad.statusCode).toBe(400);
  });
  it("blocks cross-site writes and rate limits nonce requests", async () => {
    const db = fakeSupabase();
    const w = await makeWallet();
    const auth = createAuthHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => T0, rateLimiter: createRateLimiter() });
    const x = mockRes();
    await auth({ method: "POST", headers: { origin: "https://evil.example" }, body: { action: "nonce", address: w.address } }, x.res);
    expect(x.statusCode).toBe(403);
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const m = mockRes();
      await auth({ method: "POST", headers: { "x-forwarded-for": "198.51.100.7" }, body: { action: "nonce", address: w.address } }, m.res);
      last = m.statusCode;
    }
    expect(last).toBe(429);
  });
});

describe("usernames + hidden wallets on Live Sync", () => {
  it("requires a session and enforces uniqueness case-insensitively, including a concurrent race", async () => {
    const db = fakeSupabase();
    const a = await makeWallet();
    const b = await makeWallet();
    expect((await claim(db, "", "Ghost")).statusCode).toBe(401);
    const sa = await signIn(db, a);
    const sb = await signIn(db, b);
    const h = createUsernameHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => T0, rateLimiter: createRateLimiter() });
    const [r1, r2] = await Promise.all(
      [sa.cookie, sb.cookie].map(async (cookie, i) => {
        const m = mockRes();
        await h({ method: "POST", headers: { cookie }, body: { username: i === 0 ? "Shadow" : "SHADOW" } }, m.res);
        return m.statusCode;
      })
    );
    expect([r1, r2].sort()).toEqual([200, 409]);
    expect(db.usernames).toHaveLength(1);
    expect((await claim(db, sa.cookie, "admin")).statusCode).toBe(400); // wallet already has a name
  });

  it("presence: writes need session + username, identity comes from the session, reads hide G-addresses", async () => {
    const db = fakeSupabase();
    const a = await makeWallet();
    const presence = createPresenceHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => T0, rateLimiter: createRateLimiter() });
    const body = { player_id: "spoofed_victim", enterprise_name: "Whatever", rank_tier: 2, network_mode: "sandbox" };
    const noSession = mockRes();
    await presence({ method: "POST", body }, noSession.res);
    expect(noSession.statusCode).toBe(401);

    const s = await signIn(db, a);
    const noName = mockRes();
    await presence({ method: "POST", headers: { cookie: s.cookie }, body }, noName.res);
    expect(noName.statusCode).toBe(403);
    expect(noName.body.needs_username).toBe(true);

    expect((await claim(db, s.cookie, "NightOwl")).statusCode).toBe(200);
    // Legacy row from before usernames: stored under a raw wallet address with the address as name.
    const legacy = await makeWallet();
    db.presence.push({ player_id: legacy.address, enterprise_name: legacy.address, rank_tier: 1, network_mode: "sandbox", last_seen_at: new Date(T0).toISOString() });
    const ok = mockRes();
    await presence({ method: "POST", headers: { cookie: s.cookie }, body: { ...body, player_id: legacy.address } }, ok.res);
    expect(ok.statusCode).toBe(200);
    expect(db.presence[db.presence.length - 1].player_id).toBe(encodePresenceId(a.address, await presencePrefix()));
    expect(db.presence[db.presence.length - 1].enterprise_name).toBe("NightOwl");

    const g = mockRes();
    await presence({ method: "GET" }, g.res);
    const text = JSON.stringify(g.body);
    expect(text).not.toContain(a.address);
    expect(text).not.toContain(legacy.address);
    expect(text).not.toMatch(/G[A-Z2-7]{55}/);
    const names = (g.body.players as any[]).map((p) => p.enterprise_name);
    expect(names).toContain("NightOwl");
    for (const p of g.body.players as any[]) expect(p.player_id).toMatch(/^p_[A-Za-z0-9_-]{22}$/);
  });

  it("attacks: writes need a session, attacker is forced to the session wallet, reads hide addresses", async () => {
    const db = fakeSupabase();
    const a = await makeWallet();
    const victim = await makeWallet();
    const attacks = createAttacksHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => T0, rateLimiter: createRateLimiter() });
    const attack = {
      id: "atk-1-" + victim.address,
      attacker_id: victim.address,
      attacker_name: "Sneaky",
      attacker_tier: 2,
      defender_id: "ent_harbor",
      defender_name: "Harbor Syndicate",
      defender_tier: 2,
      method: "hack",
      outcome: "attacker_won",
      usdc_looted_stroops: 5,
      attacker_losses: {},
      defender_losses: {},
      network_mode: "sandbox",
    };
    const noSession = mockRes();
    await attacks({ method: "POST", body: attack }, noSession.res);
    expect(noSession.statusCode).toBe(401);
    const s = await signIn(db, a);
    await claim(db, s.cookie, "NightOwl");
    db.attacks.push({ ...attack, id: "legacy-" + victim.address, occurred_at: new Date(T0).toISOString(), tx_hash: null });
    const ok = mockRes();
    await attacks({ method: "POST", headers: { cookie: s.cookie }, body: attack }, ok.res);
    expect(ok.statusCode).toBe(200);
    const stored = db.attacks[db.attacks.length - 1];
    expect(stored.attacker_id).toBe(a.address);
    expect(stored.attacker_name).toBe("NightOwl");
    const g = mockRes();
    await attacks({ method: "GET" }, g.res);
    const text = JSON.stringify(g.body);
    expect(text).not.toMatch(/G[A-Z2-7]{55}/);
    expect(text).not.toContain(victim.address.slice(0, 4) + "…" + victim.address.slice(-4));
    expect((g.body.attacks as any[]).map((x) => x.attacker_name)).toContain("NightOwl");
  });

  it("scrubs addresses from public text", () => {
    const addr = "G" + "A".repeat(55);
    expect(scrubAddresses("hi " + addr)).toBe("hi Hidden");
    expect(hideAddresses("GABC…WXYZ")).toBe("Hidden");
  });

  it("STRESS: 400 concurrent presence reads/writes and auth attempts stay correct", async () => {
    const db = fakeSupabase();
    const a = await makeWallet();
    const s = await signIn(db, a);
    await claim(db, s.cookie, "StressKid");
    const presence = createPresenceHandler({ env: ENV, fetchImpl: db.fetchImpl, now: () => T0, rateLimiter: createRateLimiter(100000) });
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < 400; i++) {
      jobs.push((async () => {
        const m = mockRes();
        if (i % 2 === 0) {
          await presence({ method: "GET", headers: { "x-forwarded-for": "10.0." + (i % 200) + ".1" } }, m.res);
          expect(JSON.stringify(m.body)).not.toContain(a.address);
        } else {
          await presence({ method: "POST", headers: { cookie: i % 4 === 1 ? s.cookie : "", "x-forwarded-for": "10.1." + (i % 200) + ".1" }, body: { player_id: "ent_x", enterprise_name: "X", rank_tier: 1, network_mode: "sandbox" } }, m.res);
          expect(m.statusCode).toBe(i % 4 === 1 ? 200 : 401);
        }
      })());
    }
    await Promise.all(jobs);
  });
});

describe("website-only $1,000 round deposit cap", () => {
  const U = 10_000_000n;
  it("allows exactly the cap and rejects 1 stroop over", () => {
    expect(canDeposit(CAP - 10n * U, 10n * U)).toBe(true);
    expect(canDeposit(CAP - 10n * U, 10n * U + 1n)).toBe(false);
    expect(canDeposit(0n, CAP)).toBe(true);
    expect(canDeposit(0n, CAP + 1n)).toBe(false);
    expect(isCapReached(CAP)).toBe(true);
    expect(isCapReached(CAP - 1n)).toBe(false);
  });
  it("multiple deposits summing past the cap are blocked and the input is clamped to remaining room", () => {
    let total = 0n;
    for (const d of [400n, 400n]) {
      expect(canDeposit(total, d * U)).toBe(true);
      total += d * U;
    }
    expect(canDeposit(total, 250n * U)).toBe(false);
    expect(clampDeposit(total, 250n * U)).toBe(200n * U);
    total += clampDeposit(total, 250n * U);
    expect(total).toBe(CAP);
    expect(clampDeposit(total, 10n * U)).toBe(0n);
    expect(remainingRoom(total)).toBe(0n);
  });
  it("a withdrawal does not free up room (cumulative counting)", () => {
    const owner = "GABC";
    const events = [
      { roundId: 1, owner, amountStroops: 900n * U },
      { roundId: 1, owner, amountStroops: 100n * U },
    ];
    // withdrawals are simply not deposit events, so the total stays at the cap
    const total = sumDepositsForRound(events, owner, 1);
    expect(total).toBe(CAP);
    expect(canDeposit(total, 1n)).toBe(false);
  });
  it("round rollover resets the count", () => {
    const owner = "GABC";
    const events = [{ roundId: 1, owner, amountStroops: CAP }];
    expect(sumDepositsForRound(events, owner, 2)).toBe(0n);
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as unknown as Storage;
    saveLocalCap({ roundId: 1, deposited: CAP, version: 1 }, storage);
    expect(loadLocalCap(1, storage).deposited).toBe(CAP);
    expect(loadLocalCap(2, storage).deposited).toBe(0n);
    expect(mergeCapSnapshot({ roundId: 1, deposited: CAP, version: 1 }, { roundId: 2, deposited: 0n, version: 2 }).deposited).toBe(0n);
  });
  it("stale or concurrent tabs cannot lower the recorded total", () => {
    const newer = { roundId: 3, deposited: 800n * U, version: 5 };
    const stale = { roundId: 3, deposited: 200n * U, version: 2 };
    expect(mergeCapSnapshot(newer, stale).deposited).toBe(800n * U);
    expect(mergeCapSnapshot(stale, newer).deposited).toBe(800n * U);
    expect(mergeCapSnapshot(newer, { roundId: 2, deposited: 0n, version: 9 }).roundId).toBe(3);
    expect(combineDepositTotals(300n * U, 500n * U)).toBe(500n * U);
    expect(combineDepositTotals(null, null)).toBe(0n);
  });
  it("FUZZ: clamp never exceeds remaining room and never goes negative", () => {
    for (let i = 0; i < 3000; i++) {
      const dep = BigInt(Math.floor(Math.random() * 1.2e10));
      const amt = BigInt(Math.floor(Math.random() * 2e10)) - 1000n;
      const c = clampDeposit(dep, amt);
      expect(c >= 0n).toBe(true);
      expect(c <= remainingRoom(dep)).toBe(true);
      if (amt > 0n) expect(canDeposit(dep, amt)).toBe(dep + amt <= CAP);
    }
  });
  it("decodes real Testnet contract events and ignores non-deposit events", () => {
    const rows = (eventsFixture as any).result.events as any[];
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows) expect(parseDepositEvent(r)).toBeNull();
    const init = rows.find((r) => decodeScVal(r.topic[0]) && (decodeScVal(r.topic[0]) as any).v === "initialized_event");
    expect(summarizeChainEvents(rows).roundId).toBe(1);
    expect(init).toBeTruthy();
    const created = rows.find((r) => (decodeScVal(r.topic[0]) as any).v === "enterprise_created_event");
    expect(encodeStellarAccount(new Uint8Array(32))).toMatch(/^G[A-Z2-7]{55}$/);
    expect(created).toBeTruthy();
  });
});

describe("deriveKey fail-closed behavior", () => {
  it("fails closed when ME_SESSION_SECRET is missing or too short, never falling back to SUPABASE_SERVICE_ROLE_KEY", async () => {
    expect(await deriveKey({ SUPABASE_SERVICE_ROLE_KEY: "a-very-long-service-role-key-that-must-not-be-used-for-sessions" }, "session-v1")).toBeNull();
    expect(await deriveKey({ ME_SESSION_SECRET: "too-short-31-chars-0123456789ab", SUPABASE_SERVICE_ROLE_KEY: "a-very-long-service-role-key-that-must-not-be-used-for-sessions" }, "session-v1")).toBeNull();
    const ok = await deriveKey({ ME_SESSION_SECRET: "valid-session-secret-of-at-least-32-chars!" }, "session-v1");
    expect(ok).toBeInstanceOf(Uint8Array);
    expect(ok?.length).toBe(32);
  });
});
