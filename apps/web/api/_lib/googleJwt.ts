/**
 * Minimal Supabase Auth JWT verification (ES256 via project JWKS) and Google session cookies.
 * No third-party dependency: WebCrypto only.
 */
import { deriveKey, fromB64, toB64Url, type AuthEnv } from "./auth.js";
import { getHeader, type ApiRequest } from "./supabase.js";

export interface GoogleEnv extends AuthEnv {
  SUPABASE_ANON_KEY?: string;
}

export function readGoogleEnv(): GoogleEnv {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return {
    SUPABASE_URL: proc?.env?.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: proc?.env?.SUPABASE_SERVICE_ROLE_KEY,
    ME_SESSION_SECRET: proc?.env?.ME_SESSION_SECRET,
    SUPABASE_ANON_KEY: proc?.env?.SUPABASE_ANON_KEY,
  };
}

export interface JwtClaims {
  sub: string;
  iss: string;
  exp: number;
  provider: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const te = new TextEncoder();

function decodeJson(part: string): Record<string, unknown> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(part) || part.length > 6000) return null;
  const bytes = fromB64(part);
  if (!bytes) return null;
  try {
    const v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export interface ParsedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Uint8Array;
}

/** Structural parse only; does not verify. Rejects malformed tokens and alg=none. */
export function parseJwt(token: unknown): ParsedJwt | null {
  if (typeof token !== "string" || token.length < 20 || token.length > 8192) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const header = decodeJson(parts[0]);
  const payload = decodeJson(parts[1]);
  if (!header || !payload) return null;
  if (header.alg !== "ES256") return null; // rejects none, HS256 confusion, RS256 mismatch
  if (!/^[A-Za-z0-9_-]+$/.test(parts[2])) return null;
  const signature = fromB64(parts[2]);
  if (!signature || signature.length !== 64) return null;
  return { header, payload, signingInput: parts[0] + "." + parts[1], signature };
}

export interface Jwk {
  kty?: string;
  crv?: string;
  alg?: string;
  kid?: string;
  x?: string;
  y?: string;
  use?: string;
}

export type JwksFetcher = () => Promise<Jwk[] | null>;

const jwksCache = new Map<string, { keys: Jwk[]; at: number }>();

export function makeJwksFetcher(supabaseUrl: string, fetchImpl: typeof fetch, now: () => number = Date.now, force = false): JwksFetcher {
  return async () => {
    const cached = jwksCache.get(supabaseUrl);
    if (!force && cached && now() - cached.at < 10 * 60_000) return cached.keys;
    // Forced refresh (unknown kid) is throttled to once per minute so forged kids cannot hammer the JWKS endpoint.
    if (force && cached && now() - cached.at < 60_000) return cached.keys;
    try {
      const res = await fetchImpl(supabaseUrl + "/auth/v1/.well-known/jwks.json", { headers: { Accept: "application/json" } });
      if (!res.ok) return cached?.keys ?? null;
      const data = (await res.json()) as { keys?: unknown };
      const keys = Array.isArray(data.keys) ? (data.keys as Jwk[]) : [];
      jwksCache.set(supabaseUrl, { keys, at: now() });
      return keys;
    } catch {
      return cached?.keys ?? null;
    }
  };
}

export function clearJwksCache(): void {
  jwksCache.clear();
}

async function verifyEs256(jwk: Jwk, signingInput: string, signature: Uint8Array): Promise<boolean> {
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string") return false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature as BufferSource, te.encode(signingInput));
  } catch {
    return false;
  }
}

/** Full verification: signature (JWKS, kid-aware for rotation), issuer, audience, expiry, subject, role. */
export async function verifySupabaseJwt(
  token: unknown,
  opts: { supabaseUrl: string; jwks: JwksFetcher; nowMs: number; refreshJwks?: JwksFetcher }
): Promise<JwtClaims | null> {
  const parsed = parseJwt(token);
  if (!parsed) return null;
  const kid = typeof parsed.header.kid === "string" ? parsed.header.kid : null;
  let keys = (await opts.jwks()) ?? [];
  let candidates = kid ? keys.filter((k) => k.kid === kid) : keys;
  if (candidates.length === 0 && opts.refreshJwks) {
    // Key rotation: an unknown kid triggers one fresh JWKS fetch.
    keys = (await opts.refreshJwks()) ?? [];
    candidates = kid ? keys.filter((k) => k.kid === kid) : keys;
  }
  let ok = false;
  for (const k of candidates.slice(0, 5)) {
    if (await verifyEs256(k, parsed.signingInput, parsed.signature)) { ok = true; break; }
  }
  if (!ok) return null;

  const p = parsed.payload;
  const expectedIss = opts.supabaseUrl.replace(/\/+$/, "") + "/auth/v1";
  if (p.iss !== expectedIss) return null;
  const aud = p.aud;
  const audOk = aud === "authenticated" || (Array.isArray(aud) && aud.includes("authenticated"));
  if (!audOk) return null;
  if (p.role !== "authenticated") return null;
  if (typeof p.exp !== "number" || !Number.isFinite(p.exp)) return null;
  const nowSec = Math.floor(opts.nowMs / 1000);
  if (p.exp <= nowSec) return null;
  if (typeof p.nbf === "number" && p.nbf > nowSec + 60) return null;
  if (typeof p.sub !== "string" || !UUID_RE.test(p.sub)) return null;
  if (p.is_anonymous === true) return null;
  const appMeta = p.app_metadata && typeof p.app_metadata === "object" ? (p.app_metadata as Record<string, unknown>) : {};
  const provider = typeof appMeta.provider === "string" ? appMeta.provider : null;
  return { sub: p.sub.toLowerCase(), iss: expectedIss, exp: p.exp, provider };
}

// ------------------------------------------------------------- Google session cookie

export const GOOGLE_COOKIE = "me_google";
export const GOOGLE_TTL_SEC = 7 * 24 * 60 * 60;

export async function issueGoogleSession(env: AuthEnv, sub: string, nowMs: number): Promise<string | null> {
  const key = await deriveKey(env, "google-session-v1");
  if (!key) return null;
  const iat = Math.floor(nowMs / 1000);
  const payload = toB64Url(te.encode(JSON.stringify({ g: sub, iat, exp: iat + GOOGLE_TTL_SEC })));
  const macKey = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", macKey, te.encode("g1." + payload)));
  return "g1." + payload + "." + toB64Url(mac);
}

export async function readGoogleSession(req: ApiRequest, env: AuthEnv, nowMs: number): Promise<string | null> {
  const cookie = getHeader(req, "cookie");
  if (!cookie || cookie.length > 4096) return null;
  let token: string | undefined;
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0 && part.slice(0, idx).trim() === GOOGLE_COOKIE) token = part.slice(idx + 1).trim();
  }
  if (!token || token.length > 512) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "g1") return null;
  const key = await deriveKey(env, "google-session-v1");
  if (!key) return null;
  const macKey = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", macKey, te.encode("g1." + parts[1])));
  const given = fromB64(parts[2]);
  if (!given || given.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given[i] ^ expected[i];
  if (diff !== 0) return null;
  const bytes = fromB64(parts[1]);
  if (!bytes) return null;
  try {
    const c = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (typeof c.g !== "string" || !UUID_RE.test(c.g)) return null;
    if (typeof c.exp !== "number" || c.exp <= Math.floor(nowMs / 1000)) return null;
    return c.g;
  } catch {
    return null;
  }
}

export function googleCookieHeader(token: string, maxAgeSec: number): string {
  return GOOGLE_COOKIE + "=" + token + "; Max-Age=" + maxAgeSec + "; Path=/api; HttpOnly; Secure; SameSite=Strict";
}
