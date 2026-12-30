/**
 * Starter packs: builds a TESTNET SAC transfer of 100 Test USDC from the server-held distributor
 * to a player's custodial account or verified wallet. No SDK dependency.
 * Only the Test USDC SAC may be invoked, only "transfer", only on Testnet.
 */
import {
  TEST_USDC_SAC,
  b64ToBytes,
  bytesToB64,
  decodeAccountId,
  decodeContractId,
  isTestnetPassphrase,
} from "./txGuard.js";

export const TEST_USDC_ISSUER = "GDHHEXA322ZRBIFZ6TGPKIOPROILDZEXNEALFMD26L4ZFHHCUHOLT24Z";
export const PACK_STROOPS = 1_000_000_000n; // 100 Test USDC
export const DAILY_PACK_CAP = 50;
export const PACK_LABEL = "Beta · Test USDC, no real value";

const te = new TextEncoder();
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
function base32Decode(input: string): Uint8Array | null {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of input) {
    const idx = B32.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 0xff); }
  }
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) return null;
  return Uint8Array.from(out);
}

/** Decodes an S... secret seed. Returns null for anything invalid. Never logs. */
export function decodeStellarSecret(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || !/^S[A-Z2-7]{55}$/.test(value)) return null;
  const d = base32Decode(value);
  if (!d || d.length !== 35 || d[0] !== 18 << 3) return null;
  if ((d[33] | (d[34] << 8)) !== crc16(d.subarray(0, 33))) return null;
  return d.slice(1, 33);
}

class W {
  p: number[] = [];
  u32(v: number) { this.p.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); }
  u64(v: bigint) { this.u32(Number(v >> 32n)); this.u32(Number(v & 0xffffffffn)); }
  raw(b: Uint8Array) { for (const x of b) this.p.push(x); }
  str(s: string) { const b = te.encode(s); this.u32(b.length); this.raw(b); for (let i = b.length % 4; i && i < 4; i++) this.p.push(0); }
  account(raw: Uint8Array) { this.u32(18); this.u32(0); this.u32(0); this.raw(raw); }
}

export interface TransferInput {
  distributor: string;
  recipient: string;
  sequence: bigint;
  nowSec: number;
  networkPassphrase: string;
  sorobanDataB64?: string;
  authB64?: string[];
  fee?: number;
}

/** Unsigned envelope: SAC.transfer(distributor, recipient, 100 Test USDC), time-bounded to 120s. */
export function buildPackTransfer(i: TransferInput): string {
  if (!isTestnetPassphrase(i.networkPassphrase)) throw new Error("network not allowed");
  const from = decodeAccountId(i.distributor);
  const to = decodeAccountId(i.recipient);
  const sac = decodeContractId(TEST_USDC_SAC);
  if (!from || !to || !sac) throw new Error("bad address");
  if (i.distributor === i.recipient) throw new Error("recipient is distributor");
  const w = new W();
  w.u32(2);
  w.u32(0); w.raw(from);
  w.u32(i.fee ?? 100_000);
  w.u64(i.sequence + 1n);
  w.u32(1); w.u64(0n); w.u64(BigInt(i.nowSec + 120)); // PRECOND_TIME
  w.u32(0); // memo none
  w.u32(1); // ops
  w.u32(0);
  w.u32(24); // invoke host function
  w.u32(0);
  w.u32(1); w.raw(sac);
  w.str("transfer");
  w.u32(3);
  w.account(from);
  w.account(to);
  w.u32(10); w.u64(PACK_STROOPS >> 64n); w.u64(PACK_STROOPS & 0xffffffffffffffffn);
  const auth = i.authB64 ?? [];
  if (auth.length > 4) throw new Error("too many auth");
  w.u32(auth.length);
  for (const a of auth) {
    const b = b64ToBytes(a);
    if (!b || !b.length || b.length > 8192) throw new Error("bad auth");
    w.raw(b);
  }
  // TransactionV1 operations have no extension; transaction ext follows directly.
  if (i.sorobanDataB64) {
    const sd = b64ToBytes(i.sorobanDataB64);
    if (!sd || sd.length > 16384) throw new Error("bad soroban data");
    w.u32(1); w.raw(sd);
  } else w.u32(0);
  w.u32(0);
  return bytesToB64(Uint8Array.from(w.p));
}

/** Re-checks a built pack envelope before signing: source = distributor, SAC, function transfer. */
export function inspectPackEnvelope(envelopeB64: unknown, distributor: string, networkPassphrase: unknown): boolean {
  if (!isTestnetPassphrase(networkPassphrase) || typeof envelopeB64 !== "string") return false;
  const b = b64ToBytes(envelopeB64);
  const src = decodeAccountId(distributor);
  const sac = decodeContractId(TEST_USDC_SAC);
  if (!b || !src || !sac) return false;
  const eq = (o: number, x: Uint8Array) => x.every((v, k) => b[o + k] === v);
  const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  try {
    let o = 0;
    if (u32(o) !== 2) return false; o += 4;
    if (u32(o) !== 0 || !eq(o + 4, src)) return false; o += 36;
    o += 4 + 8;
    if (u32(o) !== 1) return false; o += 4 + 16; // must be time bounded
    if (u32(o) !== 0) return false; o += 4;
    if (u32(o) !== 1) return false; o += 4;
    if (u32(o) !== 0) return false; o += 4;
    if (u32(o) !== 24 || u32(o + 4) !== 0 || u32(o + 8) !== 1) return false; o += 12;
    if (!eq(o, sac)) return false; o += 32;
    if (u32(o) !== 8 || new TextDecoder().decode(b.subarray(o + 4, o + 12)) !== "transfer") return false; o += 12;
    if (u32(o) !== 3) return false;
    return true;
  } catch {
    return false;
  }
}

export async function packSignatureBase(envelopeB64: string, networkPassphrase: string): Promise<Uint8Array | null> {
  if (!isTestnetPassphrase(networkPassphrase)) return null;
  const env = b64ToBytes(envelopeB64);
  if (!env || env.length < 8) return null;
  const n = env.length;
  if ((((env[n - 4] << 24) | (env[n - 3] << 16) | (env[n - 2] << 8) | env[n - 1]) >>> 0) !== 0) return null;
  const nid = new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(networkPassphrase)));
  const payload = new Uint8Array(36 + n - 8);
  payload.set(nid, 0); payload[35] = 2; payload.set(env.subarray(4, n - 4), 36);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", payload));
}

export function attachPackSignature(unsignedB64: string, pubRaw: Uint8Array, sig: Uint8Array): string | null {
  const env = b64ToBytes(unsignedB64);
  if (!env || sig.length !== 64) return null;
  const body = env.subarray(0, env.length - 4);
  const out = new Uint8Array(body.length + 76);
  out.set(body, 0);
  let o = body.length;
  const put = (v: number) => { out[o++] = (v >>> 24) & 255; out[o++] = (v >>> 16) & 255; out[o++] = (v >>> 8) & 255; out[o++] = v & 255; };
  put(1); out.set(pubRaw.subarray(28), o); o += 4; put(64); out.set(sig, o);
  return bytesToB64(out);
}

/**
 * Unsigned classic TESTNET transaction: the custodial account adds a trustline to
 * Test USDC (USDC:issuer) so the SAC transfer can credit it. Source = the account itself.
 */
export function buildTrustlineTx(i: { account: string; sequence: bigint; nowSec: number; networkPassphrase: string }): string {
  if (!isTestnetPassphrase(i.networkPassphrase)) throw new Error("network not allowed");
  const src = decodeAccountId(i.account);
  const issuer = decodeAccountId(TEST_USDC_ISSUER);
  if (!src || !issuer) throw new Error("bad address");
  const w = new W();
  w.u32(2);
  w.u32(0); w.raw(src);
  w.u32(100_000);
  w.u64(i.sequence + 1n);
  w.u32(1); w.u64(0n); w.u64(BigInt(i.nowSec + 120));
  w.u32(0); // memo none
  w.u32(1); // ops
  w.u32(0); // op source = tx source
  w.u32(6); // CHANGE_TRUST
  w.u32(1); // ASSET_TYPE_CREDIT_ALPHANUM4
  w.raw(new TextEncoder().encode("USDC"));
  w.u32(0); w.raw(issuer);
  w.u64(9223372036854775807n); // max limit
  w.u32(0); // transaction ext (v1)
  w.u32(0); // signatures
  return bytesToB64(Uint8Array.from(w.p));
}

/** True when the Horizon account record already holds the Test USDC trustline. */
export function hasTestUsdcTrustline(account: unknown): boolean {
  const balances = account && typeof account === "object" ? (account as { balances?: unknown }).balances : null;
  if (!Array.isArray(balances)) return false;
  return balances.some((b) => b && typeof b === "object" && (b as Record<string, unknown>).asset_code === "USDC" && (b as Record<string, unknown>).asset_issuer === TEST_USDC_ISSUER);
}
