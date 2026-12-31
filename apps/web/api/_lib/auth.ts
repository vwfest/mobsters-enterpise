/**
 * Username rules, Stellar address decoding, SEP-53 signature verification,
 * signed session tokens, and opaque public ids for Live Sync.
 *
 * Server-only. Never returns or logs wallet addresses or secrets.
 */
import { getHeader, type ApiRequest, type SupabaseEnv } from "./supabase.js";

// ---------------------------------------------------------------- usernames

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

/** Reserved for staff / game roles (impersonation protection), matched on the skeleton form. */
const RESERVED_EXACT = new Set([
  "admin", "admins", "administrator", "administrators", "mod", "mods", "moderator", "moderators",
  "judge", "judges", "owner", "owners", "system", "sysadmin", "root", "support", "staff", "official",
  "team", "dev", "devs", "developer", "server", "bot", "bots", "null", "undefined", "anonymous",
  "you", "self", "gm", "helpdesk", "security",
]);
/** Reserved when they appear anywhere in the skeleton (long, distinctive tokens). */
const RESERVED_CONTAINS = [
  "admin", "moderator", "mobstersenterpise", "mobstersenterprise", "mobsterenterprise", "botthief", "official", "support",
];
/** Profanity blocked anywhere in the skeleton. */
const PROFANITY_CONTAINS = [
  "fuck", "shit", "bitch", "cunt", "asshole", "bastard", "dick", "pussy", "whore", "slut", "nigg",
  "faggot", "retard", "porn", "penis", "vagina", "dildo", "wanker", "bollock", "twat", "jizz",
];
/**
 * Ambiguous profanity: blocked as the whole name, as a prefix/suffix, or next to digits/underscores,
 * but allowed inside ordinary words (e.g. "night_owl" -> skeleton contains "tit").
 */
const PROFANITY_EDGE = ["tit", "tits", "cum", "sex", "fag", "hoe", "anal", "ass"];
/** Short profanity blocked only as the whole name. */
const PROFANITY_EXACT = new Set(["ass", "fag", "cum", "tit", "tits", "sex", "kkk", "hoe", "anal"]);

const LEET: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "6": "g", "7": "t", "8": "b", "9": "g",
};

/** Lowercase, drop underscores, fold leetspeak and repeated letters, fold l -> i. */
export function usernameSkeleton(name: string): string {
  let s = name.toLowerCase().replace(/_/g, "");
  s = s.replace(/[0-9]/g, (d) => LEET[d] ?? d);
  s = s.replace(/l/g, "i");
  s = s.replace(/(.)\1+/g, "$1");
  return s;
}

export type UsernameCheck = { ok: true; value: string; key: string } | { ok: false; error: string };

export function validateUsername(value: unknown): UsernameCheck {
  if (typeof value !== "string") return { ok: false, error: "Username must be text." };
  // Bound work on hostile input before any processing.
  if (value.length > 64) return { ok: false, error: "Username must be 3-20 characters." };
  const trimmed = value.trim();
  if (trimmed.length < USERNAME_MIN || trimmed.length > USERNAME_MAX) {
    return { ok: false, error: "Username must be 3-20 characters." };
  }
  if (!USERNAME_RE.test(trimmed)) {
    return { ok: false, error: "Use only letters, numbers, and underscores (A-Z, 0-9, _)." };
  }
  const flat = trimmed.toLowerCase().replace(/_/g, "");
  const forms = new Set([usernameSkeleton(trimmed), flat, flat.replace(/(.)\1+/g, "$1")]);
  const collapse = (w: string) => w.replace(/(.)\1+/g, "$1");
  for (const form of forms) {
    if (RESERVED_EXACT.has(form)) return { ok: false, error: "That username is reserved." };
    if (RESERVED_CONTAINS.some((w) => form.includes(w) || (collapse(w).length >= 4 && form.includes(collapse(w))))) {
      return { ok: false, error: "That username is reserved." };
    }
    if (PROFANITY_EXACT.has(form)) return { ok: false, error: "That username is not allowed." };
    if (PROFANITY_CONTAINS.some((w) => form.includes(w) || (collapse(w).length >= 4 && form.includes(collapse(w))))) {
      return { ok: false, error: "That username is not allowed." };
    }
  }
  const flatRaw = trimmed.toLowerCase();
  for (const w of PROFANITY_EDGE) {
    const c = collapse(w);
    for (const word of new Set([w, c])) {
      if (
        flat === word ||
        flat.startsWith(word) && /[0-9_]/.test(flatRaw) ||
        flat.endsWith(word) && /[0-9_]/.test(flatRaw) ||
        flatRaw.startsWith(word + "_") ||
        flatRaw.endsWith("_" + word) ||
        flatRaw.includes("_" + word + "_")
      ) {
        return { ok: false, error: "That username is not allowed." };
      }
    }
  }
  // Staff-looking prefixes: mod1, ModKing, admin_, judge2 ...
  if (/^mods?([0-9_].*)?$/.test(flat) || /^(admin|judge)/.test(flat) || /^mods?[0-9_]/.test(flatRaw)) {
    return { ok: false, error: "That username is reserved." };
  }
  return { ok: true, value: trimmed, key: trimmed.toLowerCase() };
}

// ---------------------------------------------------------------- stellar keys

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Decode(input: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of input) {
    const idx = B32.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Returns the raw 32-byte ed25519 key for a valid G... StrKey, else null. */
export function decodeStellarPublicKey(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || !/^G[A-Z2-7]{55}$/.test(value)) return null;
  const decoded = base32Decode(value);
  if (!decoded || decoded.length !== 35 || decoded[0] !== 6 << 3) return null;
  const payload = decoded.subarray(0, 33);
  if ((decoded[33] | (decoded[34] << 8)) !== crc16(payload)) return null;
  return payload.subarray(1);
}

const EMBEDDED_ADDRESS_RE = /G[A-Z2-7]{55}/g;
const SHORT_ADDRESS_RE = /G[A-Z2-7]{3}\s*(?:\u2026|\.{2,3})\s*[A-Z2-7]{4}/g;

/** Removes any full or shortened G... address embedded in public text. */
export function scrubAddresses(text: string): string {
  return text.replace(EMBEDDED_ADDRESS_RE, "Hidden").replace(SHORT_ADDRESS_RE, "Hidden");
}

// ---------------------------------------------------------------- encoding helpers

const te = new TextEncoder();

export function toB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64(input: string): Uint8Array | null {
  try {
    const norm = input.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(norm + "=".repeat((4 - (norm.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ---------------------------------------------------------------- SEP-53

export const SEP53_PREFIX = "Stellar Signed Message:\n";

export async function sep53Digest(message: string): Promise<Uint8Array> {
  const prefix = te.encode(SEP53_PREFIX);
  const body = te.encode(message);
  const joined = new Uint8Array(prefix.length + body.length);
  joined.set(prefix, 0);
  joined.set(body, prefix.length);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
}

function decodeSignature(sig: unknown): Uint8Array | null {
  if (typeof sig !== "string" || sig.length < 86 || sig.length > 88) return null;
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(sig)) return null;
  const buf = fromB64(sig);
  return buf && buf.length === 64 ? buf : null;
}

/** Verifies a SEP-53 message signature (Freighter signMessage) against a G... address. Never throws. */
export async function verifySep53Signature(address: unknown, message: unknown, signature: unknown): Promise<boolean> {
  try {
    if (typeof message !== "string" || message.length === 0 || message.length > 1024) return false;
    const raw = decodeStellarPublicKey(address);
    if (!raw) return false;
    const sig = decodeSignature(signature);
    if (!sig) return false;
    const key = await crypto.subtle.importKey("raw", raw as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, sig as BufferSource, (await sep53Digest(message)) as BufferSource);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- secrets & ids

export interface AuthEnv extends SupabaseEnv {
  ME_SESSION_SECRET?: string;
}

export function readAuthEnv(): AuthEnv {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return {
    SUPABASE_URL: proc?.env?.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: proc?.env?.SUPABASE_SERVICE_ROLE_KEY,
    ME_SESSION_SECRET: proc?.env?.ME_SESSION_SECRET,
  };
}

async function hmac(keyBytes: Uint8Array, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", keyBytes as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, te.encode(data)));
}

/** Derives a purpose-specific key. Prefers ME_SESSION_SECRET, falls back to the service role key. */
export async function deriveKey(env: AuthEnv, purpose: string): Promise<Uint8Array | null> {
  const base =
    typeof env.ME_SESSION_SECRET === "string" && env.ME_SESSION_SECRET.length >= 32
      ? env.ME_SESSION_SECRET
      : typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" && env.SUPABASE_SERVICE_ROLE_KEY.length > 0
        ? env.SUPABASE_SERVICE_ROLE_KEY
        : null;
  if (!base) return null;
  return hmac(te.encode(base), "mobsters-enterpise:" + purpose);
}

export const OPAQUE_ID_RE = /^p_[A-Za-z0-9_-]{22}$/;

/** Stable, keyed, non-reversible public id for a stored player id (wallet or legacy local id). */
export async function opaqueIdFor(key: Uint8Array, storedId: string): Promise<string> {
  return "p_" + toB64Url((await hmac(key, "opaque:" + storedId)).subarray(0, 16));
}

export async function sha256Hex(input: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(input))));
}

export function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return toB64Url(buf);
}

// ---------------------------------------------------------------- sessions

export const SESSION_COOKIE = "me_session";
export const SESSION_TTL_SEC = 12 * 60 * 60;

export interface SessionClaims {
  /** The verified wallet G... address (kept server-side only). */
  w: string;
  iat: number;
  exp: number;
}

export async function issueSessionToken(key: Uint8Array, wallet: string, nowMs: number): Promise<string> {
  const iat = Math.floor(nowMs / 1000);
  const claims: SessionClaims = { w: wallet, iat, exp: iat + SESSION_TTL_SEC };
  const payload = toB64Url(te.encode(JSON.stringify(claims)));
  const mac = toB64Url(await hmac(key, "s1." + payload));
  return "s1." + payload + "." + mac;
}

export async function verifySessionToken(key: Uint8Array, token: unknown, nowMs: number): Promise<SessionClaims | null> {
  if (typeof token !== "string" || token.length > 512) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "s1") return null;
  const payload = parts[1];
  const mac = parts[2];
  if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]{43}$/.test(mac)) return null;
  const expected = await hmac(key, "s1." + payload);
  const given = fromB64(mac);
  if (!given || !timingSafeEqualBytes(given, expected)) return null;
  try {
    const bytes = fromB64(payload);
    if (!bytes) return null;
    const claims = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as Record<string, unknown>;
    if (!claims || typeof claims !== "object") return null;
    if (typeof claims.w !== "string" || !decodeStellarPublicKey(claims.w)) return null;
    if (typeof claims.iat !== "number" || typeof claims.exp !== "number") return null;
    if (!Number.isInteger(claims.iat) || !Number.isInteger(claims.exp)) return null;
    const nowSec = Math.floor(nowMs / 1000);
    if (claims.exp <= nowSec || claims.iat > nowSec + 60 || claims.exp - claims.iat > SESSION_TTL_SEC) return null;
    return { w: claims.w, iat: claims.iat, exp: claims.exp };
  } catch {
    return null;
  }
}

export function readCookie(req: ApiRequest, name: string): string | undefined {
  const cookie = getHeader(req, "cookie");
  if (!cookie || cookie.length > 4096) return undefined;
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return undefined;
}

export function sessionCookieHeader(token: string, maxAgeSec: number): string {
  return SESSION_COOKIE + "=" + token + "; Max-Age=" + maxAgeSec + "; Path=/api; HttpOnly; Secure; SameSite=Strict";
}

export async function readSession(req: ApiRequest, env: AuthEnv, nowMs: number): Promise<SessionClaims | null> {
  const key = await deriveKey(env, "session-v1");
  if (!key) return null;
  return verifySessionToken(key, readCookie(req, SESSION_COOKIE), nowMs);
}

// ---------------------------------------------------------------- origin / CSRF

const STATIC_ORIGINS = new Set([
  "https://mobsters-enterprise.vercel.app",
  "https://mobsters-enterpise.vercel.app",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:4173",
]);
const PREVIEW_ORIGIN_RE = /^https:\/\/mobsters-enterpise-[a-z0-9-]+\.vercel\.app$/;

export function isAllowedOrigin(origin: string): boolean {
  return STATIC_ORIGINS.has(origin) || PREVIEW_ORIGIN_RE.test(origin);
}

/**
 * CSRF guard for cookie-authenticated writes: browsers always send Origin on
 * cross-site POSTs, so a present-but-foreign Origin is rejected. Also honours
 * Sec-Fetch-Site when present.
 */
export function isCrossSiteWrite(req: ApiRequest): boolean {
  const origin = getHeader(req, "origin");
  if (origin !== undefined && !isAllowedOrigin(origin)) return true;
  const site = getHeader(req, "sec-fetch-site");
  if (site === "cross-site") return true;
  return false;
}
