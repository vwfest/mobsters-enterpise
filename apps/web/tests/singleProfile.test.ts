import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createGoogleHandler } from "../api/google";
import { createUsernameHandler } from "../api/username";
import { createAuthHandler } from "../api/auth";
import { createCustodialHandler } from "../api/custodial";
import { createStarterPackHandler } from "../api/starter-pack";
import { clearJwksCache, issueGoogleSession, type Jwk } from "../api/_lib/googleJwt";
import { decodeStellarPublicKey, deriveKey, issueSessionToken, sep53Digest } from "../api/_lib/auth";
import type { ApiResponse } from "../api/_lib/supabase";
import { generateTestnetKeypair, importSeedForSigning } from "../api/_lib/custody";
import {
  forgetWalletProfile, hasPendingLink, hasSeenMerge, loadWalletProfile, markMergeSeen,
  mergePromptKey, rememberWalletProfile, WALLET_PROFILE_KEY,
} from "../src/engine/walletProfile";
import { completeGoogleSignIn, fetchGoogleState, startGoogleSignIn } from "../src/engine/googleAuth";
import { saveWalletSession } from "../src/engine/wallet";
import { loadWorld, saveWorld } from "../src/engine/storage";

const SB = "https://hihzwgdplltwpzdnzvaa.supabase.co";
const CUSTODY = { ME_CUSTODY_KEY: "custody-test-key-0123456789abcdef0123456789" };
const ENV = { SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "test_service_role_key_placeholder_for_tests", SUPABASE_ANON_KEY: "anon_public_placeholder", ...CUSTODY };
const T0 = Date.now();
const G1 = "11111111-2222-4333-8444-555555555555";
const G2 = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
type Row = Record<string, any>;
type Wallet = Awaited<ReturnType<typeof generateTestnetKeypair>>;
let W1: Wallet, W2: Wallet;
let signing: CryptoKey;
let jwk: Jwk;
const limiter = { check: () => ({ allowed: true, retryAfterSec: 0 }) };

function b64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
beforeAll(async () => {
  clearJwksCache();
  W1 = await generateTestnetKeypair();
  W2 = await generateTestnetKeypair();
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  signing = kp.privateKey;
  const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
  jwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y, kid: "k1", alg: "ES256", use: "sig" } as Jwk;
});
afterEach(() => { vi.unstubAllGlobals(); });

const tokens = new Map<string, string>();
async function token(sub: string) {
  if (!tokens.has(sub)) {
    const enc = new TextEncoder();
    const h = b64(enc.encode(JSON.stringify({ alg: "ES256", kid: "k1" })));
    const p = b64(enc.encode(JSON.stringify({
      sub, iss: SB + "/auth/v1", aud: "authenticated", role: "authenticated",
      exp: Math.floor(T0 / 1000) + 3600, app_metadata: { provider: "google" },
    })));
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signing, enc.encode(h + "." + p));
    tokens.set(sub, h + "." + p + "." + b64(new Uint8Array(sig)));
  }
  return tokens.get(sub)!;
}
async function gc(sub = G1, at = T0) { return "me_google=" + await issueGoogleSession(ENV, sub, at); }
async function wc(w = W1, at = T0) { return "me_session=" + await issueSessionToken((await deriveKey(ENV, "session-v1"))!, w.publicKey, at); }
async function both(sub = G1, w = W1) { return (await gc(sub)) + "; " + (await wc(w)); }

function database() {
  const t: Record<string, Row[]> = {
    me_usernames: [], me_custodial_accounts: [], me_retired_profiles: [],
    me_custodial_actions: [], me_starter_packs: [], me_auth_nonces: [], me_deposit_log: [],
  };
  let uid = 0;
  let failTable = "";
  let failMerge = false;
  let exchangeSub = G1;
  const external: string[] = [];
  const rows = (name: string) => (t[name] ??= []);
  const add = (over: Row) => {
    const name = String(over.username ?? "Player" + (uid + 1));
    const r: Row = { player_uid: "uid-" + ++uid, wallet_address: null, google_user_id: null, username: name, username_key: name.toLowerCase(), ...over };
    rows("me_usernames").push(r);
    return r;
  };
  const conflicts = (candidate: Row, except?: Row) => rows("me_usernames").some(r =>
    r !== except && (
      r.username_key === candidate.username_key ||
      (candidate.google_user_id && r.google_user_id === candidate.google_user_id) ||
      (candidate.wallet_address && r.wallet_address === candidate.wallet_address)
    )) || rows("me_retired_profiles").some(r => r.username_key === candidate.username_key);

  const fetchImpl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    await Promise.resolve();
    if (u.hostname !== new URL(SB).hostname) {
      external.push(u.hostname);
      if (u.hostname === "friendbot.stellar.org") return Response.json({});
      return Response.json({}, { status: 500 });
    }
    if (u.pathname === "/auth/v1/token") return Response.json({ access_token: await token(exchangeSub) });
    if (u.pathname === "/rest/v1/rpc/me_merge_google_profile") {
      if (failMerge) return Response.json({}, { status: 503 });
      // Model the atomic SQL transaction; supabase migration itself is exercised separately.
      const g = rows("me_usernames").find(r => r.google_user_id === body.p_google);
      const w = rows("me_usernames").find(r => r.wallet_address === body.p_wallet);
      const out = (status: string, extra: Row = {}) => Response.json({ status, ...extra });
      if (g && w && g === w) return out("already_linked", { username: w.username });
      if (!g) return out("no_duplicate");
      if (g.wallet_address) return out("google_linked");
      if (w?.google_user_id) return out("wallet_linked");
      if (rows("me_starter_packs").some(p => p.google_user_id === body.p_google && p.status === "reserved")) return out("pending");
      if (!w) { g.wallet_address = body.p_wallet; return out("merged", { username: g.username, retired_username: null }); }
      rows("me_retired_profiles").push({ retired_player_uid: g.player_uid, username: g.username, username_key: g.username_key, google_user_id: body.p_google, survived_player_uid: w.player_uid });
      t.me_usernames = rows("me_usernames").filter(r => r !== g);
      w.google_user_id = body.p_google;
      return out("merged", { username: w.username, retired_username: g.username });
    }
    if (u.pathname === "/rest/v1/rpc/me_reserve_starter_pack") {
      rows("me_starter_packs").push({ google_user_id: body.p_google, recipient: body.p_recipient, recipient_kind: body.p_kind, status: "reserved" });
      return Response.json("reserved");
    }
    const name = u.pathname.split("/").pop()!;
    if (name === failTable) return Response.json({}, { status: 503 });
    const match = (r: Row) => [...u.searchParams].every(([k, v]) => {
      if (k === "select" || k === "limit" || k === "order") return true;
      if (v === "is.null") return r[k] == null;
      if (v.startsWith("eq.")) return String(r[k] ?? "") === v.slice(3) && r[k] != null;
      if (v.startsWith("gt.")) return String(r[k] ?? "") > v.slice(3);
      return true;
    });
    if (method === "GET") return Response.json(rows(name).filter(match).map(r => ({ ...r })));
    if (method === "POST") {
      const list = rows(name);
      if (name === "me_usernames") {
        if (conflicts(body)) return Response.json({}, { status: 409 });
        add(body);
      } else {
        const pk = name === "me_auth_nonces" ? "nonce_hash" : "google_user_id";
        if (list.some(r => r[pk] === body[pk])) return Response.json({}, { status: 409 });
        list.push({ funded_at: null, used_at: null, ...body });
      }
      return new Response(null, { status: 201 });
    }
    if (method === "PATCH") {
      const hit = rows(name).filter(match);
      if (name === "me_usernames" && hit.some(r => conflicts({ ...r, ...body }, r))) return Response.json({}, { status: 409 });
      for (const r of hit) Object.assign(r, body);
      return Response.json(hit.map(r => ({ ...r })));
    }
    return Response.json([], { status: 404 });
  };

  const deps = { env: () => ENV, fetchImpl: fetchImpl as typeof fetch, now: () => T0, rateLimiter: limiter as any };
  const google = createGoogleHandler({ ...deps, jwks: async () => [jwk], custodyEnv: () => CUSTODY });
  const username = createUsernameHandler(deps);
  const auth = createAuthHandler(deps);
  const custodial = createCustodialHandler({ ...deps, sleep: async () => {} });
  const starter = createStarterPackHandler(deps);

  async function call(h: (req: any, res: ApiResponse) => Promise<void>, cookie: string, body?: unknown, headers: Record<string, string> = {}) {
    let status = 200;
    let data: any = null;
    const outHeaders: Record<string, string> = {};
    const res: ApiResponse = {
      setHeader(n, v) { outHeaders[n.toLowerCase()] = v; },
      status(c) { status = c; return res; },
      json(p) { data = p; },
      end() {},
    };
    await h({ method: body === undefined ? "GET" : "POST", headers: { cookie, ...headers }, ...(body === undefined ? {} : { body }) }, res);
    return { status, body: data as Record<string, any>, cookie: (outHeaders["set-cookie"] ?? "").split(";")[0] };
  }
  return {
    t, add, external, fetchImpl,
    setFail: (name: string) => { failTable = name; },
    setFailMerge: (v: boolean) => { failMerge = v; },
    setExchange: (sub: string) => { exchangeSub = sub; },
    signGoogle: async (sub = G1, walletCookie = "", extra: Row = {}) =>
      call(google, walletCookie, { action: "exchange", access_token: await token(sub), ...extra }),
    google: (cookie: string, body?: unknown, headers?: Record<string, string>) => call(google, cookie, body, headers),
    claim: (cookie: string, name: string, extra: Row = {}) => call(username, cookie, { username: name, ...extra }),
    available: async (name: string) => {
      let data: any;
      await username({ method: "GET", url: "/api/username?username=" + name, query: { username: name } }, { setHeader() {}, status() { return this; }, json(p: unknown) { data = p; } } as ApiResponse);
      return data;
    },
    auth: (cookie: string, body?: unknown) => call(auth, cookie, body),
    custodial: (cookie: string, body?: unknown) => call(custodial, cookie, body),
    starter: (cookie: string) => call(starter, cookie),
  };
}
type DB = ReturnType<typeof database>;

function invariants(db: DB) {
  for (const col of ["google_user_id", "wallet_address", "username_key"]) {
    const vals = db.t.me_usernames.map(r => r[col]).filter(Boolean);
    expect(new Set(vals).size).toBe(vals.length);
  }
  const active = new Set(db.t.me_usernames.map(r => r.username_key));
  for (const r of db.t.me_retired_profiles) expect(active.has(r.username_key)).toBe(false);
  expect(db.t.me_deposit_log).toHaveLength(0);
}

async function verifyWallet(db: DB, w: Wallet, existingCookie = "") {
  const n = await db.auth("", { action: "nonce", address: w.publicKey });
  expect(n.status).toBe(200);
  const key = await importSeedForSigning(w.seed, decodeStellarPublicKey(w.publicKey)!);
  const sig = await crypto.subtle.sign("Ed25519", key, (await sep53Digest(n.body.message)) as BufferSource);
  const signature = btoa(String.fromCharCode(...new Uint8Array(sig)));
  const v = await db.auth("", { action: "verify", address: w.publicKey, nonce: n.body.nonce, signature });
  expect(v.status).toBe(200);
  return [existingCookie, v.cookie].filter(Boolean).join("; ");
}

describe("one profile across wallet and Google", () => {
  it("wallet first: Google sign-in links to the same username and player without creating custody", async () => {
    const db = database();
    const wallet = await verifyWallet(db, W1);
    await db.claim(wallet, "OriginalBoss");
    const before = (await db.auth(wallet)).body;
    const login = await db.signGoogle(G1, wallet, { wallet_hint: W1.publicKey });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ username: "OriginalBoss", linked_wallet: true, custodial: "not_needed", link_status: "linked" });
    const g = (await db.google(login.cookie)).body;
    expect(g.player_id).toBe(before.player_id);
    expect(db.t.me_usernames).toHaveLength(1);
    expect(db.t.me_custodial_accounts).toHaveLength(0);
    expect(db.external).toHaveLength(0);
  });

  it("expired wallet session: remembered wallet defers custody until a fresh wallet signature", async () => {
    const db = database();
    db.add({ username: "OriginalBoss", wallet_address: W1.publicKey });
    const expired = await wc(W1, T0 - 13 * 3600_000);
    const login = await db.signGoogle(G1, expired, { wallet_hint: W1.publicKey });
    expect(login.body.link_status).toBe("verify_wallet");
    expect(db.t.me_custodial_accounts).toHaveLength(0);
    expect(db.t.me_usernames[0].google_user_id).toBeNull();
    expect((await db.claim(login.cookie, "Duplicate", { wallet_hint: W1.publicKey })).status).toBe(409);
    const cookie = await verifyWallet(db, W1, login.cookie);
    expect((await db.google(cookie, { action: "link", wallet_hint: W1.publicKey })).body).toMatchObject({ linked: true, username: "OriginalBoss" });
    expect(db.t.me_usernames).toHaveLength(1);
    expect(db.t.me_custodial_accounts).toHaveLength(0);
  });

  it("legacy wallet without a username: the first username belongs to both identities", async () => {
    const db = database();
    const wallet = await wc();
    const login = await db.signGoogle(G1, wallet);
    expect(login.body.link_status).toBe("choose_username");
    expect(db.t.me_custodial_accounts).toHaveLength(0);
    const claimed = await db.claim(wallet + "; " + login.cookie, "SingleName", { google_expected: true, wallet_hint: W1.publicKey });
    expect(claimed.status).toBe(200);
    expect(db.t.me_usernames).toHaveLength(1);
    expect(db.t.me_usernames[0]).toMatchObject({ wallet_address: W1.publicKey, google_user_id: G1, username: "SingleName" });
  });

  it("Google first: player gets custody, then explicitly links a verified wallet", async () => {
    const db = database();
    const login = await db.signGoogle();
    expect(login.body.custodial).toBe("ready");
    expect((await db.claim(login.cookie, "GoogleFirst")).status).toBe(200);
    expect((await db.custodial(login.cookie)).body.available).toBe(true);
    const cookie = await verifyWallet(db, W1, login.cookie);
    expect((await db.google(cookie)).body.can_merge).toBe(true);
    const saved = structuredClone(db.t.me_custodial_accounts);
    expect((await db.google(cookie, { action: "merge", confirm: true })).body).toMatchObject({ merged: true, username: "GoogleFirst", retired_username: null });
    expect(db.t.me_usernames).toHaveLength(1);
    expect(db.t.me_usernames[0].wallet_address).toBe(W1.publicKey);
    expect(db.t.me_custodial_accounts).toEqual(saved);
    expect((await db.custodial(login.cookie)).body).toMatchObject({ available: false, dormant: true });
  });

  it("Google first before choosing a username: connecting a named wallet keeps the wallet name", async () => {
    const db = database();
    db.add({ username: "WalletName", wallet_address: W1.publicKey });
    const login = await db.signGoogle();
    const cookie = await verifyWallet(db, W1, login.cookie);
    expect((await db.google(cookie, { action: "link" })).body.username).toBe("WalletName");
    expect(db.t.me_usernames).toHaveLength(1);
  });

  it("Google first before choosing a username and then adding a new wallet creates one combined profile", async () => {
    const db = database();
    const login = await db.signGoogle();
    const cookie = await verifyWallet(db, W1, login.cookie);
    expect((await db.claim(cookie, "Combined", { google_expected: true })).status).toBe(200);
    expect(db.t.me_usernames).toHaveLength(1);
    expect(db.t.me_usernames[0]).toMatchObject({ google_user_id: G1, wallet_address: W1.publicKey });
  });

  it("Google-only players still receive a custodial account and can reclaim the same profile on refresh", async () => {
    const db = database();
    const login = await db.signGoogle();
    await db.claim(login.cookie, "OnlyGoogle");
    const again = await db.signGoogle();
    expect(again.body).toMatchObject({ username: "OnlyGoogle", linked_wallet: false, custodial: "ready" });
    expect(db.t.me_custodial_accounts).toHaveLength(1);
    expect((await db.google(login.cookie)).body.username).toBe("OnlyGoogle");
    expect((await db.starter(login.cookie)).body.eligible).toBe(true);
  });

  it("refresh and a new device resolve to the linked wallet profile without custody", async () => {
    const db = database();
    db.add({ username: "OriginalBoss", wallet_address: W1.publicKey });
    const first = await db.signGoogle(G1, await wc());
    const a = (await db.google(first.cookie)).body;
    db.setExchange(G1);
    const device = await db.google("", { action: "exchange_code", code: "goodcode123", code_verifier: "v".repeat(64) });
    expect(device.status).toBe(200);
    const b = (await db.google(device.cookie)).body;
    expect(b).toMatchObject({ username: "OriginalBoss", linked_wallet: true, player_id: a.player_id });
    expect(db.t.me_custodial_accounts).toHaveLength(0);
    expect((await db.custodial(device.cookie, { action: "create_enterprise", params: { name: "Other", initial_deposit: "1" }, idempotency_key: "new-device-1" })).status).toBe(409);
    expect(JSON.stringify(b)).not.toContain(W1.publicKey);
    expect((await db.starter(device.cookie)).body.eligible).toBe(true);
  });
});

describe("explicit merge of existing duplicates", () => {
  async function duplicate() {
    const db = database();
    const google = await db.signGoogle();
    await db.claim(google.cookie, "ExtraGoogle");
    const wallet = db.add({ username: "OriginalBoss", wallet_address: W1.publicKey });
    return { db, wallet: { ...wallet }, cookie: await both() };
  }

  it("keeps the wallet profile, retires the Google username, and leaves custody and funds untouched", async () => {
    const { db, wallet, cookie } = await duplicate();
    db.t.me_starter_packs.push({ google_user_id: G1, status: "sent", recipient: db.t.me_custodial_accounts[0].public_key });
    const custody = structuredClone(db.t.me_custodial_accounts);
    const packs = structuredClone(db.t.me_starter_packs);
    const external = [...db.external];

    const login = await db.signGoogle(G1, await wc());
    expect(login.body.link_status).toBe("merge_required");
    expect((await db.google(cookie)).body).toMatchObject({ can_merge: true, username: "ExtraGoogle", wallet_username: "OriginalBoss" });
    expect((await db.google(cookie, { action: "link" })).status).toBe(409);
    expect((await db.google(cookie, { action: "merge" })).status).toBe(400);

    const merged = await db.google(cookie, { action: "merge", confirm: true, google_username: "ExtraGoogle", wallet_username: "OriginalBoss" });
    expect(merged.status).toBe(200);
    expect(merged.body).toMatchObject({ username: "OriginalBoss", retired_username: "ExtraGoogle" });
    expect(db.t.me_usernames).toEqual([{ ...wallet, google_user_id: G1 }]);
    expect(db.t.me_retired_profiles).toHaveLength(1);
    expect(db.t.me_custodial_accounts).toEqual(custody);
    expect(db.t.me_starter_packs).toEqual(packs);
    expect(db.external).toEqual(external);
    expect((await db.available("ExtraGoogle")).available).toBe(false);

    const again = await db.signGoogle(G1);
    expect(again.body).toMatchObject({ username: "OriginalBoss", linked_wallet: true, custodial: "dormant" });
    expect((await db.google(await gc(), { action: "continue_google_only", confirm: true })).status).toBe(409);
    expect((await db.custodial(await gc(), { action: "withdraw_cash", params: { amount: 1 }, idempotency_key: "after-merge-1" })).status).toBe(409);
    invariants(db);
  });

  it("merges the legacy case where the existing wallet never claimed a username", async () => {
    const db = database();
    const g = await db.signGoogle();
    await db.claim(g.cookie, "Stonedstallone");
    const cookie = g.cookie + "; " + await wc();
    const r = await db.google(cookie, { action: "merge", confirm: true });
    expect(r.body).toMatchObject({ merged: true, username: "Stonedstallone" });
    expect(db.t.me_usernames).toHaveLength(1);
    expect(db.t.me_usernames[0]).toMatchObject({ wallet_address: W1.publicKey, google_user_id: G1 });
    expect(db.t.me_custodial_accounts).toHaveLength(1);
  });

  it("leaves both profiles intact if the merge transaction fails or a transfer is pending", async () => {
    const { db, cookie } = await duplicate();
    const before = structuredClone(db.t.me_usernames);
    db.setFailMerge(true);
    expect((await db.google(cookie, { action: "merge", confirm: true })).status).toBe(502);
    db.setFailMerge(false);
    db.t.me_starter_packs.push({ google_user_id: G1, status: "reserved" });
    expect((await db.google(cookie, { action: "merge", confirm: true })).status).toBe(409);
    expect(db.t.me_usernames).toEqual(before);
    expect(db.t.me_retired_profiles).toHaveLength(0);
  });

  it("rejects a stale confirmation after another tab changed the profiles", async () => {
    const { db, cookie } = await duplicate();
    const r = await db.google(cookie, { action: "merge", confirm: true, google_username: "ExtraGoogle", wallet_username: null });
    expect(r.status).toBe(409);
    expect(db.t.me_usernames).toHaveLength(2);
  });
});

describe("takeover protection", () => {
  it("requires both verified sessions for linking and merging", async () => {
    const db = database();
    db.add({ username: "ExtraGoogle", google_user_id: G1 });
    db.add({ username: "OriginalBoss", wallet_address: W1.publicKey });
    const before = structuredClone(db.t.me_usernames);
    const cookies = [
      "", await gc(), await wc(),
      await gc(G1, T0 - 8 * 86400_000) + "; " + await wc(),
      await gc() + "; " + await wc(W1, T0 - 13 * 3600_000),
      "me_google=forged; " + await wc(),
      await gc() + "; me_session=forged",
      "me_session=" + (await gc()).split("=")[1] + "; me_google=" + (await wc()).split("=")[1],
    ];
    for (const cookie of cookies) {
      for (const action of ["link", "merge"]) {
        const r = await db.google(cookie, { action, confirm: true, wallet_hint: W1.publicKey, p_google: G1, p_wallet: W1.publicKey });
        expect(r.status).toBe(401);
      }
    }
    expect(db.t.me_usernames).toEqual(before);
  });

  it("ignores identity fields in the body and only merges the profiles proved by sessions", async () => {
    const db = database();
    db.add({ username: "Victim", wallet_address: W2.publicKey });
    db.add({ username: "Attacker", google_user_id: G1 });
    const r = await db.google(await both(G1, W1), { action: "merge", confirm: true, p_google: G2, p_wallet: W2.publicKey, wallet_address: W2.publicKey });
    expect(r.status).toBe(200);
    expect(db.t.me_usernames.find(x => x.username === "Victim")?.google_user_id).toBeNull();
    expect(db.t.me_usernames.find(x => x.username === "Attacker")?.wallet_address).toBe(W1.publicKey);
  });

  it("does not overwrite either side of an existing one-to-one link", async () => {
    const db = database();
    db.add({ username: "OriginalBoss", wallet_address: W1.publicKey, google_user_id: G1 });
    db.add({ username: "SecondGoogle", google_user_id: G2 });
    const before = structuredClone(db.t.me_usernames);
    const otherGoogle = await db.signGoogle(G2, await wc());
    expect(otherGoogle.body.link_status).toBe("conflict");
    const otherWallet = await db.signGoogle(G1, await wc(W2));
    expect(otherWallet.body.link_status).toBe("conflict");
    for (const action of ["link", "merge"]) {
      expect((await db.google(await both(G2, W1), { action, confirm: true })).status).toBe(409);
      expect((await db.google(await both(G1, W2), { action, confirm: true })).status).toBe(409);
    }
    expect(db.t.me_usernames).toEqual(before);
    expect(db.t.me_custodial_accounts).toHaveLength(0);
    expect((await db.google(await both(G2, W1))).body).toMatchObject({ conflict: true, can_merge: false });
  });

  it("rejects cross-site requests and a browser wallet that differs from the verified session", async () => {
    const db = database();
    db.add({ username: "OriginalBoss", wallet_address: W1.publicKey });
    const login = await db.signGoogle(G1, await wc(), { wallet_hint: W2.publicKey });
    expect(login.body.link_status).toBe("verify_wallet");
    const cookie = await both();
    expect((await db.google(cookie, { action: "link", wallet_hint: W2.publicKey })).status).toBe(409);
    expect((await db.google(cookie, { action: "merge", confirm: true }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await db.google(cookie, { action: "link" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await db.claim(cookie, "Another", { wallet_hint: W2.publicKey })).status).toBe(409);
    expect((await db.google(cookie, { action: "continue_google_only", confirm: true })).status).toBe(409);
    expect(db.t.me_usernames[0].google_user_id).toBeNull();
    expect(db.t.me_custodial_accounts).toHaveLength(0);
  });

  it("fails closed on database errors and malformed wallet hints", async () => {
    const db = database();
    db.setFail("me_usernames");
    expect((await db.signGoogle(G1, await wc())).status).toBe(502);
    db.setFail("");
    for (const wallet_hint of ["", 1, {}, [], "G".repeat(56), "x' or 1=1"]) {
      expect((await db.signGoogle(G1, "", { wallet_hint })).status).toBe(400);
    }
    expect(db.t.me_custodial_accounts).toHaveLength(0);
  });

  it("allows an explicit Google-only choice only after the wallet session is signed out", async () => {
    const db = database();
    const login = await db.signGoogle(G1, "", { wallet_hint: W1.publicKey });
    expect(db.t.me_custodial_accounts).toHaveLength(0);
    expect((await db.google(login.cookie, { action: "continue_google_only" })).status).toBe(400);
    expect((await db.google(login.cookie, { action: "continue_google_only", confirm: true })).body.custodial).toBe("ready");
    expect(db.t.me_custodial_accounts).toHaveLength(1);
  });

  it("does not create a second username when both sessions already have separate or conflicting profiles", async () => {
    const db = database();
    db.add({ username: "ExtraGoogle", google_user_id: G1 });
    expect((await db.claim(await both(), "Another")).status).toBe(409);
    expect(db.t.me_usernames).toHaveLength(1);
    expect((await db.claim(await wc(), "Another", { google_expected: true })).status).toBe(401);
    db.add({ username: "WalletTaken", wallet_address: W2.publicKey, google_user_id: G2 });
    expect((await db.claim(await both("22222222-2222-4333-8444-555555555555", W2), "WalletTaken")).status).toBe(409);
  });
});

describe("concurrency and stress", () => {
  it("repeated concurrent sign-ins create no custody and preserve the wallet profile", async () => {
    const db = database();
    db.add({ username: "OriginalBoss", wallet_address: W1.publicKey });
    const wallet = await wc();
    await token(G1);
    const rs = await Promise.all(Array.from({ length: 30 }, () => db.signGoogle(G1, wallet)));
    expect(rs.every(r => r.status === 200 && r.body.link_status === "linked")).toBe(true);
    expect(db.t.me_usernames).toHaveLength(1);
    expect(db.t.me_custodial_accounts).toHaveLength(0);
  });

  it("different Google accounts racing for one wallet: exactly one wins", async () => {
    const db = database();
    db.add({ username: "OriginalBoss", wallet_address: W1.publicKey });
    await Promise.all([token(G1), token(G2)]);
    const wallet = await wc();
    const rs = await Promise.all([db.signGoogle(G1, wallet), db.signGoogle(G2, wallet)]);
    expect(rs.filter(r => r.body.link_status === "linked")).toHaveLength(1);
    expect(rs.filter(r => r.body.link_status === "conflict")).toHaveLength(1);
    expect(db.t.me_custodial_accounts).toHaveLength(0);
    invariants(db);
  });

  it("one Google account racing to link two wallets links to only one", async () => {
    const db = database();
    db.add({ username: "WallOne", wallet_address: W1.publicKey });
    db.add({ username: "WallTwo", wallet_address: W2.publicKey });
    const rs = await Promise.all([
      db.signGoogle(G1, await wc(W1)),
      db.signGoogle(G1, await wc(W2)),
    ]);
    expect(rs.filter(r => r.body.link_status === "linked")).toHaveLength(1);
    expect(db.t.me_usernames.filter(r => r.google_user_id === G1)).toHaveLength(1);
    expect(db.t.me_custodial_accounts).toHaveLength(0);
    invariants(db);
  });

  it("concurrent merges to two wallets retire the duplicate only once", async () => {
    const db = database();
    db.add({ username: "ExtraGoogle", google_user_id: G1 });
    db.add({ username: "WallOne", wallet_address: W1.publicKey });
    db.add({ username: "WallTwo", wallet_address: W2.publicKey });
    const rs = await Promise.all(Array.from({ length: 20 }, async (_, i) =>
      db.google(await both(G1, i % 2 ? W1 : W2), { action: "merge", confirm: true })));
    expect(rs.filter(r => r.status === 200)).toHaveLength(10);
    expect(rs.filter(r => r.status === 409)).toHaveLength(10);
    expect(db.t.me_retired_profiles).toHaveLength(1);
    expect(db.t.me_usernames).toHaveLength(2);
    invariants(db);
  });

  it("STRESS: 120 players in both sign-in orders and duplicate merges remain consistent", async () => {
    const db = database();
    const players = await Promise.all(Array.from({ length: 120 }, async (_, i) => {
      const sub = "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0");
      const wallet = await generateTestnetKeypair();
      await token(sub);
      return { i, sub, wallet };
    }));
    // Limit batches so the test remains predictable on small machines.
    for (let start = 0; start < players.length; start += 20) {
      await Promise.all(players.slice(start, start + 20).map(async ({ i, sub, wallet }) => {
        const w = await wc(wallet);
        if (i % 3 === 0) {
          db.add({ username: "Wallet_" + i, wallet_address: wallet.publicKey });
          expect((await db.signGoogle(sub, w)).body.link_status).toBe("linked");
        } else {
          const login = await db.signGoogle(sub);
          expect((await db.claim(login.cookie, "Google_" + i)).status).toBe(200);
          if (i % 3 === 2) db.add({ username: "Wallet_" + i, wallet_address: wallet.publicKey });
          const cookie = login.cookie + "; " + w;
          const r = await db.google(cookie, i % 3 === 2 ? { action: "merge", confirm: true } : { action: "link" });
          expect(r.status).toBe(200);
        }
        const state = (await db.google(await gc(sub))).body;
        expect(state.username).toBe(i % 3 === 1 ? "Google_" + i : "Wallet_" + i);
        expect(state.linked_wallet).toBe(true);
      }));
    }
    expect(db.t.me_usernames).toHaveLength(120);
    expect(db.t.me_custodial_accounts).toHaveLength(80);
    expect(db.t.me_retired_profiles).toHaveLength(40);
    invariants(db);
  }, 60_000);
});

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
}

describe("browser memory across the Google redirect", () => {
  function browser() {
    const local = new MemoryStorage();
    const session = new MemoryStorage();
    const location = { origin: "https://mobsters-enterpise.vercel.app", pathname: "/play", search: "", hash: "", assign: vi.fn() };
    vi.stubGlobal("window", { localStorage: local, sessionStorage: session, location, history: { state: null, replaceState() {} } });
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);
    vi.stubGlobal("location", location);
    return { local, session, location };
  }

  it("keeps the saved world and sends only a wallet hint across Google sign-in", async () => {
    const b = browser();
    const w = { connected: true, mode: "freighter" as const, publicKey: W1.publicKey, network: "TESTNET" };
    saveWalletSession(w);
    const world = loadWorld();
    saveWorld(world);
    const original = b.local.getItem("mobsters_enterpise_world_v1");
    let sent: any;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("action=config")) return Response.json({ enabled: true, supabase_url: SB, anon_key: "anon" });
      sent = JSON.parse(String(init?.body));
      return Response.json({ enabled: true, signed_in: true, username: "OriginalBoss", linked_wallet: true });
    }));
    expect((await startGoogleSignIn(world.activeProfileId)).ok).toBe(true);
    expect(hasPendingLink()).toBe(true);
    b.location.search = "?code=goodcode123";
    expect((await completeGoogleSignIn())?.ok).toBe(true);
    expect(sent.wallet_hint).toBe(W1.publicKey);
    expect(loadWalletProfile()?.profileId).toBe(world.activeProfileId);
    expect(b.local.getItem("mobsters_enterpise_world_v1")).toBe(original);
    expect(Object.keys(loadWorld().enterprises)).toEqual(Object.keys(world.enterprises));
  });

  it("remembers a previously used wallet after disconnect, forgets it on explicit choice, and tolerates corrupt data", () => {
    const b = browser();
    rememberWalletProfile({ wallet: { connected: true, mode: "freighter", publicKey: W1.publicKey, network: "TESTNET" }, profileId: "ent_a", username: "OriginalBoss" });
    expect(loadWalletProfile()?.username).toBe("OriginalBoss");
    forgetWalletProfile();
    expect(loadWalletProfile()).toBeNull();
    b.local.setItem(WALLET_PROFILE_KEY, "{broken");
    expect(loadWalletProfile()).toBeNull();
    const key = mergePromptKey("ExtraGoogle", null);
    expect(hasSeenMerge(key)).toBe(false);
    markMergeSeen(key);
    expect(hasSeenMerge(key)).toBe(true);
  });

  it("a new device with empty browser storage has no remembered wallet", async () => {
    browser();
    expect(loadWalletProfile()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ enabled: true, signed_in: true, username: "OriginalBoss", linked_wallet: true })));
    expect(await fetchGoogleState()).toMatchObject({ signedIn: true, username: "OriginalBoss", linkedWallet: true });
  });
});
