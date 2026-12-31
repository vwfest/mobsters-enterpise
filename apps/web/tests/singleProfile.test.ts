import { STORAGE_KEY } from "../src/engine/storage";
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
const ENV = { SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: "test_service_role_key_placeholder_for_tests", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", SUPABASE_ANON_KEY: "anon_public_placeholder", ...CUSTODY };
const T0 = Date.now();
const G1 = "11111111-2222-4333-8444-555555555555";
const G2 = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
type Row = Record<string, any>;
type Wallet = Awaited<ReturnType<typeof generateTestnetKeypair>>;
let W1: Wallet, W2: Wallet;
let signing: CryptoKey;
let jwk: Jwk;
function cookieList(h: unknown): string[] { return Array.isArray(h) ? h.map(String) : typeof h === "string" ? [h] : []; }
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
    const outHeaders: Record<string, string | string[]> = {};
    const res: ApiResponse = {
      setHeader(n, v) { outHeaders[n.toLowerCase()] = v; },
      status(c) { status = c; return res; },
      json(p) { data = p; },
      end() {},
    };
    await h({ method: body === undefined ? "GET" : "POST", headers: { cookie, ...headers }, ...(body === undefined ? {} : { body }) }, res);
    return { status, body: data as Record<string, any>, cookie: cookieList(outHeaders["set-cookie"]).find((c) => !c.includes("Max-Age=0"))?.split(";")[0] ?? "" };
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

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, String(v)); }
  removeItem(k: string) { this.data.delete(k); }
}


describe("wallet OR Google: fully separate identities", () => {
  it("wallet first: Google sign-in does not link, creates its own custodial account, and clears the wallet cookie", async () => {
    const db = database();
    const wallet = await verifyWallet(db, W1);
    await db.claim(wallet, "OriginalBoss");
    const login = await db.signGoogle(G1, wallet, { wallet_hint: W1.publicKey });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ signed_in: true, linked_wallet: false });
    expect(login.body.username ?? null).toBeNull();
    const w = db.t.me_usernames.find((r) => r.wallet_address === W1.publicKey);
    expect(w!.google_user_id).toBeNull();
    expect(db.t.me_usernames).toHaveLength(1);
    expect(db.t.me_custodial_accounts).toHaveLength(1);
    invariants(db);
  });

  it("Google first: claiming a Google username then signing in a wallet keeps two separate profiles", async () => {
    const db = database();
    const g = await db.signGoogle(G1);
    expect(g.status).toBe(200);
    const gc1 = g.cookie;
    expect((await db.claim(gc1, "GoogleKid")).status).toBe(200);
    const wallet = await verifyWallet(db, W1);
    expect((await db.claim(wallet, "WalletBoss")).status).toBe(200);
    expect(db.t.me_usernames).toHaveLength(2);
    const grow = db.t.me_usernames.find((r) => r.google_user_id === G1);
    const wrow = db.t.me_usernames.find((r) => r.wallet_address === W1.publicKey);
    expect(grow!.wallet_address).toBeNull();
    expect(wrow!.google_user_id).toBeNull();
    expect(grow!.username).toBe("GoogleKid");
    expect(wrow!.username).toBe("WalletBoss");
    invariants(db);
  });

  it("Google username claim is not blocked by a remembered wallet hint", async () => {
    const db = database();
    const g = await db.signGoogle(G1);
    const r = await db.claim(g.cookie, "SoloGoogle", { wallet_hint: W1.publicKey });
    expect(r.status).toBe(200);
    expect(db.t.me_usernames[0].google_user_id).toBe(G1);
  });

  it("a wallet sign-in clears the Google cookie, and a Google sign-in clears the wallet cookie", async () => {
    const db = database();
    const g = await db.signGoogle(G1);
    expect(g.cookie.startsWith("me_google=")).toBe(true);
    // wallet verify response carries a cleared Google cookie
    const n = await db.auth("", { action: "nonce", address: W1.publicKey });
    const key = await importSeedForSigning(W1.seed, decodeStellarPublicKey(W1.publicKey)!);
    const sig = await crypto.subtle.sign("Ed25519", key, (await sep53Digest(n.body.message)) as BufferSource);
    const signature = btoa(String.fromCharCode(...new Uint8Array(sig)));
    let headers: any = null;
    const auth = createAuthHandler({ env: () => ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: limiter as any });
    await auth({ method: "POST", headers: { cookie: g.cookie }, body: { action: "verify", address: W1.publicKey, nonce: n.body.nonce, signature } }, {
      setHeader(name: string, v: unknown) { if (name.toLowerCase() === "set-cookie") headers = v; },
      status() { return this; }, json() {}, end() {},
    } as unknown as ApiResponse);
    const list = cookieList(headers);
    expect(list.some((c) => c.startsWith("me_session=") && !c.includes("Max-Age=0"))).toBe(true);
    expect(list.some((c) => c.startsWith("me_google=") && c.includes("Max-Age=0"))).toBe(true);

    // Google exchange response carries a cleared wallet cookie
    let gh: any = null;
    const google = createGoogleHandler({ env: () => ENV, fetchImpl: db.fetchImpl as any, now: () => T0, rateLimiter: limiter as any, jwks: async () => [jwk], custodyEnv: () => CUSTODY });
    await google({ method: "POST", headers: { cookie: await wc(W1) }, body: { action: "exchange", access_token: await token(G2) } }, {
      setHeader(name: string, v: unknown) { if (name.toLowerCase() === "set-cookie") gh = v; },
      status() { return this; }, json() {}, end() {},
    } as unknown as ApiResponse);
    const gl = cookieList(gh);
    expect(gl.some((c) => c.startsWith("me_google=") && !c.includes("Max-Age=0"))).toBe(true);
    expect(gl.some((c) => c.startsWith("me_session=") && c.includes("Max-Age=0"))).toBe(true);
  });

  it("switching back and forth never leaves both sessions active and never links rows", async () => {
    const db = database();
    for (let i = 0; i < 20; i++) {
      const wallet = await verifyWallet(db, i % 2 ? W2 : W1);
      const login = await db.signGoogle(i % 2 ? G2 : G1, wallet);
      expect(login.status).toBe(200);
    }
    for (const r of db.t.me_usernames) expect(Boolean(r.wallet_address && r.google_user_id)).toBe(false);
    invariants(db);
  });

  it("link and merge endpoints refuse with 410 and change nothing", async () => {
    const db = database();
    db.add({ wallet_address: W1.publicKey, username: "WalletGuy" });
    db.add({ google_user_id: G1, username: "GoogleKid" });
    const before = JSON.stringify(db.t.me_usernames);
    for (const action of ["link", "merge"]) {
      const r = await db.google(await both(G1, W1), { action, confirm: true });
      expect(r.status).toBe(410);
    }
    expect(JSON.stringify(db.t.me_usernames)).toBe(before);
  });

  it("a Google account linked to a wallet in the past is still its own Google profile", async () => {
    const db = database();
    db.add({ wallet_address: W1.publicKey, google_user_id: G1, username: "LegacyLinked" });
    const g = await db.google(await gc(G1));
    expect(g.body).toMatchObject({ signed_in: true, username: "LegacyLinked", linked_wallet: false, can_merge: false });
    const c = await db.custodial(await gc(G1));
    expect(c.body.linked_wallet).not.toBe(true);
    expect(c.status).toBe(200);
  });

  it("STRESS: 60 Google and wallet sign-ins in random order never create a linked row", async () => {
    const db = database();
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < 60; i++) {
      if (rnd() < 0.5) await db.signGoogle(rnd() < 0.5 ? G1 : G2, await wc(rnd() < 0.5 ? W1 : W2), { wallet_hint: W1.publicKey });
      else await verifyWallet(db, rnd() < 0.5 ? W1 : W2, await gc(G1));
    }
    for (const r of db.t.me_usernames) expect(Boolean(r.wallet_address && r.google_user_id)).toBe(false);
    invariants(db);
  });
});

describe("browser memory across the Google redirect", () => {
  function browser() {
    const local = new MemoryStorage();
    const session = new MemoryStorage();
    const location = { origin: "https://mobsters-enterprise.vercel.app", pathname: "/play", search: "", hash: "", assign: vi.fn() };
    vi.stubGlobal("window", { localStorage: local, sessionStorage: session, location, history: { state: null, replaceState() {} } });
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);
    vi.stubGlobal("location", location);
    return { local, session, location };
  }

  it("keeps the saved world and sends no wallet hint or pending link across Google sign-in", async () => {
    const b = browser();
    const w = { connected: true, mode: "freighter" as const, publicKey: W1.publicKey, network: "TESTNET" };
    saveWalletSession(w);
    const world = loadWorld();
    saveWorld(world);
    const original = b.local.getItem(STORAGE_KEY);
    let sent: any;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("action=config")) return Response.json({ enabled: true, supabase_url: SB, anon_key: "anon" });
      sent = JSON.parse(String(init?.body));
      return Response.json({ enabled: true, signed_in: true, username: "OriginalBoss", linked_wallet: true });
    }));
    expect((await startGoogleSignIn(world.activeProfileId)).ok).toBe(true);
    expect(hasPendingLink()).toBe(false);
    b.location.search = "?code=goodcode123";
    expect((await completeGoogleSignIn())?.ok).toBe(true);
    expect(sent.wallet_hint).toBeUndefined();
    
    expect(b.local.getItem(STORAGE_KEY)).toBe(original);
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
