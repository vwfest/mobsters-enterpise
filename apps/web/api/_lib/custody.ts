/**
 * Step 3 slice 1: custody of server-held Stellar TESTNET keypairs for Google-only players.
 * - Ed25519 keypairs generated with WebCrypto (no Stellar SDK dependency).
 * - Secret seed encrypted with AES-256-GCM, random 96-bit IV per record, AAD bound to the
 *   Google (Supabase) user id and the key version. Key derived from ME_CUSTODY_KEY only
 *   (no fallback to other secrets).
 * - The secret never leaves the server, is never logged, and is never returned.
 * TESTNET ONLY: funding uses Testnet Friendbot and the network column is constrained to 'testnet'.
 */
import { fromB64, toB64Url } from "./auth.js";
import { sbInsert, sbPatchReturning, sbSelect } from "./store.js";
import type { FetchLike } from "./supabase.js";

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const CURRENT_KEY_VERSION = 1;

const te = new TextEncoder();
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface CustodyEnv {
  ME_CUSTODY_KEY?: string;
  ME_CUSTODY_KEY_PREVIOUS?: string;
}

export function readCustodyEnv(): CustodyEnv {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return { ME_CUSTODY_KEY: proc?.env?.ME_CUSTODY_KEY, ME_CUSTODY_KEY_PREVIOUS: proc?.env?.ME_CUSTODY_KEY_PREVIOUS };
}

// ------------------------------------------------------------------ strkey

function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32[(value >>> bits) & 31];
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Stellar StrKey: version byte || payload || CRC16-XModem (little endian). */
export function encodeStrKey(versionByte: number, payload: Uint8Array): string {
  const body = new Uint8Array(1 + payload.length);
  body[0] = versionByte;
  body.set(payload, 1);
  const crc = crc16(body);
  const full = new Uint8Array(body.length + 2);
  full.set(body, 0);
  full[body.length] = crc & 0xff;
  full[body.length + 1] = (crc >> 8) & 0xff;
  return base32Encode(full);
}

export interface GeneratedKeypair {
  publicKey: string;
  /** Raw 32-byte ed25519 seed. Caller must encrypt or discard; never log. */
  seed: Uint8Array;
}

export async function generateTestnetKeypair(): Promise<GeneratedKeypair> {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const seed = typeof jwk.d === "string" ? fromB64(jwk.d) : null;
  if (pub.length !== 32 || !seed || seed.length !== 32) throw new Error("keygen failed");
  return { publicKey: encodeStrKey(6 << 3, pub), seed };
}

/** Imports a seed for signing (server-side only). */
export async function importSeedForSigning(seed: Uint8Array, publicKeyRaw: Uint8Array): Promise<CryptoKey> {
  if (seed.length !== 32 || publicKeyRaw.length !== 32) throw new Error("bad key");
  return crypto.subtle.importKey(
    "jwk",
    { kty: "OKP", crv: "Ed25519", d: toB64Url(seed), x: toB64Url(publicKeyRaw), ext: false },
    { name: "Ed25519" },
    false,
    ["sign"]
  );
}

// ------------------------------------------------------------------ encryption

export interface EncryptedSecret {
  enc_secret: string;
  iv: string;
  key_version: number;
}

function aad(googleUserId: string, keyVersion: number): Uint8Array {
  return te.encode("mobsters-enterpise:custody:testnet:" + googleUserId.toLowerCase() + ":v" + keyVersion);
}

async function custodyAesKey(secret: string, keyVersion: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", te.encode(secret) as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: te.encode("mobsters-enterpise:custody:salt"), info: te.encode("aes-256-gcm:v" + keyVersion) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

function validCustodySecret(v: unknown): v is string {
  return typeof v === "string" && v.length >= 32 && v.length <= 1024;
}

export function custodyConfigured(env: CustodyEnv): boolean {
  return validCustodySecret(env.ME_CUSTODY_KEY);
}

export async function encryptSeed(
  env: CustodyEnv,
  googleUserId: string,
  seed: Uint8Array,
  keyVersion = CURRENT_KEY_VERSION
): Promise<EncryptedSecret | null> {
  if (!custodyConfigured(env) || !UUID_RE.test(googleUserId) || seed.length !== 32) return null;
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await custodyAesKey(env.ME_CUSTODY_KEY as string, keyVersion);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: aad(googleUserId, keyVersion) as BufferSource, tagLength: 128 }, key, seed as BufferSource)
  );
  return { enc_secret: toB64Url(ct), iv: toB64Url(iv), key_version: keyVersion };
}

/**
 * Decrypts a stored seed. Returns null on any tamper, wrong user (AAD), wrong key, or malformed input.
 * key_version selects the key: the current version uses ME_CUSTODY_KEY; older versions may use
 * ME_CUSTODY_KEY_PREVIOUS during rotation.
 */
export async function decryptSeed(
  env: CustodyEnv,
  googleUserId: string,
  rec: { enc_secret: unknown; iv: unknown; key_version: unknown },
  currentVersion = CURRENT_KEY_VERSION
): Promise<Uint8Array | null> {
  if (!UUID_RE.test(googleUserId)) return null;
  if (typeof rec.enc_secret !== "string" || typeof rec.iv !== "string") return null;
  if (typeof rec.key_version !== "number" || !Number.isInteger(rec.key_version) || rec.key_version < 1) return null;
  if (!/^[A-Za-z0-9_-]{16}$/.test(rec.iv) || !/^[A-Za-z0-9_-]{40,512}$/.test(rec.enc_secret)) return null;
  let secret: unknown = null;
  if (rec.key_version === currentVersion) secret = env.ME_CUSTODY_KEY;
  else if (rec.key_version < currentVersion) secret = env.ME_CUSTODY_KEY_PREVIOUS;
  if (!validCustodySecret(secret)) return null;
  const iv = fromB64(rec.iv);
  const ct = fromB64(rec.enc_secret);
  if (!iv || iv.length !== 12 || !ct || ct.length !== 48) return null;
  try {
    const key = await custodyAesKey(secret, rec.key_version);
    const pt = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad(googleUserId, rec.key_version) as BufferSource, tagLength: 128 },
        key,
        ct as BufferSource
      )
    );
    return pt.length === 32 ? pt : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ storage + provisioning

export interface CustodialRow {
  google_user_id: string;
  public_key: string;
  enc_secret: string;
  iv: string;
  key_version: number;
  funded_at: string | null;
}

export async function loadCustodial(
  fetchImpl: FetchLike,
  cfg: { url: string; serviceKey: string },
  googleUserId: string
): Promise<CustodialRow | null> {
  if (!UUID_RE.test(googleUserId)) return null;
  const rows = await sbSelect(
    fetchImpl as typeof fetch,
    cfg,
    "me_custodial_accounts",
    "select=google_user_id,public_key,enc_secret,iv,key_version,funded_at&google_user_id=eq." + googleUserId + "&limit=1"
  );
  const r = rows[0] as Record<string, unknown> | undefined;
  if (!r || typeof r.public_key !== "string" || typeof r.enc_secret !== "string" || typeof r.iv !== "string") return null;
  return {
    google_user_id: googleUserId,
    public_key: r.public_key,
    enc_secret: r.enc_secret,
    iv: r.iv,
    key_version: typeof r.key_version === "number" ? r.key_version : Number(r.key_version),
    funded_at: typeof r.funded_at === "string" ? r.funded_at : null,
  };
}

export type ProvisionResult =
  | { ok: true; created: boolean; funded: boolean }
  | { ok: false; reason: "not_configured" | "storage" | "invalid_user" };

async function fundViaFriendbot(fetchImpl: FetchLike, publicKey: string): Promise<boolean> {
  try {
    const res = await fetchImpl(FRIENDBOT_URL + "?addr=" + encodeURIComponent(publicKey), { method: "GET" });
    if (res.ok) return true;
    // Friendbot answers 400 when the account already exists; treat an existing account as funded.
    const text = await res.text().catch(() => "");
    return /op_already_exists|already exists/i.test(text);
  } catch {
    return false;
  }
}

/**
 * Ensures the Google user has a custodial TESTNET account. Idempotent and race-safe:
 * the primary key on google_user_id means concurrent first sign-ins store exactly one keypair;
 * the loser discards its freshly generated key (never funded, never stored).
 */
export async function ensureCustodialAccount(
  fetchImpl: FetchLike,
  cfg: { url: string; serviceKey: string },
  env: CustodyEnv,
  googleUserId: string,
  nowMs: number
): Promise<ProvisionResult> {
  const sub = googleUserId.toLowerCase();
  if (!UUID_RE.test(sub)) return { ok: false, reason: "invalid_user" };
  if (!custodyConfigured(env)) return { ok: false, reason: "not_configured" };
  try {
    let row = await loadCustodial(fetchImpl, cfg, sub);
    let created = false;
    if (!row) {
      const kp = await generateTestnetKeypair();
      const enc = await encryptSeed(env, sub, kp.seed);
      kp.seed.fill(0);
      if (!enc) return { ok: false, reason: "not_configured" };
      const ins = await sbInsert(fetchImpl as typeof fetch, cfg, "me_custodial_accounts", {
        google_user_id: sub,
        public_key: kp.publicKey,
        enc_secret: enc.enc_secret,
        iv: enc.iv,
        key_version: enc.key_version,
        network: "testnet",
      });
      if (ins.ok) created = true;
      else if (ins.status !== 409) return { ok: false, reason: "storage" };
      row = await loadCustodial(fetchImpl, cfg, sub);
      if (!row) return { ok: false, reason: "storage" };
    }
    let funded = Boolean(row.funded_at);
    if (!funded) {
      funded = await fundViaFriendbot(fetchImpl, row.public_key);
      if (funded) {
        await sbPatchReturning(
          fetchImpl as typeof fetch,
          cfg,
          "me_custodial_accounts",
          "google_user_id=eq." + sub + "&funded_at=is.null",
          { funded_at: new Date(nowMs).toISOString() }
        );
      }
    }
    return { ok: true, created, funded };
  } catch {
    return { ok: false, reason: "storage" };
  }
}
