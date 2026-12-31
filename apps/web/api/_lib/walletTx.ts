/**
 * Freighter live actions: strict checks on a wallet-signed transaction envelope.
 *
 * The server prepares the unsigned envelope itself and returns it with an HMAC approval.
 * On submit, the signed envelope's transaction body must be byte-identical to that prepared
 * envelope, so no operation, argument, fee, auth entry, or source can be changed or added.
 * The single signature must verify against the session wallet on Testnet.
 */
import {
  b64ToBytes, decodeAccountId, decodeContractId, GAME_CONTRACT, TESTNET_PASSPHRASE, transactionSignatureBase,
} from "./txGuard.js";

export const WALLET_ACTIONS = ["attack", "scout_enterprise"] as const;
export type WalletAction = (typeof WALLET_ACTIONS)[number];

class R {
  pos = 0;
  constructor(public b: Uint8Array) {}
  u32(): number {
    if (this.pos + 4 > this.b.length) throw new Error("eof");
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.pos, 4).getUint32(0);
    this.pos += 4;
    return v;
  }
  raw(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.b.length) throw new Error("eof");
    const v = this.b.subarray(this.pos, this.pos + n);
    this.pos += n;
    return v;
  }
  skip(n: number) { this.raw(n); }
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

export interface EnvelopeHeader {
  fn: string;
  /** Offset of the signatures count, for an unsigned envelope this is the last 4 bytes. */
  maxTime: bigint | null;
}

/** Header checks shared by prepared and signed envelopes. Does not walk arguments. */
export function inspectWalletHeader(b: Uint8Array, expectedSource: string): EnvelopeHeader | null {
  const expected = decodeAccountId(expectedSource);
  const game = decodeContractId(GAME_CONTRACT);
  if (!expected || !game) return null;
  try {
    const r = new R(b);
    if (r.u32() !== 2) return null; // ENVELOPE_TYPE_TX only
    if (r.u32() !== 0) return null; // KEY_TYPE_ED25519 (no muxed source)
    if (!same(r.raw(32), expected)) return null;
    r.u32(); // fee
    r.skip(8); // seq
    const pre = r.u32();
    let maxTime: bigint | null = null;
    if (pre === 1) {
      r.skip(8);
      const hi = BigInt(r.u32());
      maxTime = (hi << 32n) | BigInt(r.u32());
    } else if (pre !== 0) return null;
    if (r.u32() !== 0) return null; // memo none
    if (r.u32() !== 1) return null; // exactly one operation
    if (r.u32() !== 0) return null; // no operation source
    if (r.u32() !== 24) return null; // INVOKE_HOST_FUNCTION
    if (r.u32() !== 0) return null; // invoke contract
    if (r.u32() !== 1) return null; // contract address
    if (!same(r.raw(32), game)) return null;
    const len = r.u32();
    if (len > 64) return null;
    const fn = new TextDecoder("utf-8", { fatal: true }).decode(r.raw(len));
    if (!(WALLET_ACTIONS as readonly string[]).includes(fn)) return null;
    return { fn, maxTime };
  } catch {
    return null;
  }
}

function decode(xdr: unknown): Uint8Array | null {
  if (typeof xdr !== "string" || xdr.length === 0 || xdr.length > 40000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(xdr)) return null;
  return b64ToBytes(xdr);
}

/** Prepared unsigned envelope: valid header and zero signatures. */
export function checkPreparedEnvelope(xdr: unknown, source: string, action: string): EnvelopeHeader | null {
  const b = decode(xdr);
  if (!b || b.length < 8) return null;
  const h = inspectWalletHeader(b, source);
  if (!h || h.fn !== action) return null;
  const n = new DataView(b.buffer, b.byteOffset + b.length - 4, 4).getUint32(0);
  return n === 0 ? h : null;
}

export type SignedCheck =
  | { ok: true; fn: string }
  | { ok: false; error: string };

/**
 * Signed envelope must carry exactly the prepared transaction body plus one valid signature
 * by the session wallet.
 */
export async function checkSignedEnvelope(
  signedXdr: unknown,
  preparedXdr: unknown,
  source: string,
  action: string,
): Promise<SignedCheck> {
  const prepared = checkPreparedEnvelope(preparedXdr, source, action);
  if (!prepared) return { ok: false, error: "This action expired or was not prepared. Try again." };
  const s = decode(signedXdr);
  const p = decode(preparedXdr)!;
  const bad = { ok: false as const, error: "The signed transaction does not match the prepared action. Nothing was submitted." };
  if (!s || s.length !== p.length + 4 + 4 + 64) return bad;
  const head = inspectWalletHeader(s, source);
  if (!head || head.fn !== action) return bad;
  if (!same(s.subarray(0, p.length - 4), p.subarray(0, p.length - 4))) return bad;
  const dv = new DataView(s.buffer, s.byteOffset);
  if (dv.getUint32(p.length - 4) !== 1) return bad;
  const hint = s.subarray(p.length, p.length + 4);
  const key = decodeAccountId(source)!;
  if (!same(hint, key.subarray(28))) return bad;
  if (dv.getUint32(p.length + 4) !== 64) return bad;
  const sig = s.subarray(p.length + 8, p.length + 72);
  const hash = await transactionSignatureBase(preparedXdr as string, TESTNET_PASSPHRASE);
  if (!hash) return bad;
  try {
    const pub = await crypto.subtle.importKey("raw", key as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "Ed25519" }, pub, sig as BufferSource, hash as BufferSource);
    if (!ok) return { ok: false, error: "The wallet signature could not be verified. Nothing was submitted." };
  } catch {
    return { ok: false, error: "The wallet signature could not be verified. Nothing was submitted." };
  }
  return { ok: true, fn: head.fn };
}
