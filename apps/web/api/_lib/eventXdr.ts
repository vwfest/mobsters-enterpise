/** Minimal XDR readers for Soroban contract events (no SDK dependency). */

export function b64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export class Reader {
  pos = 0;
  constructor(public b: Uint8Array) {}
  u32(): number {
    if (this.pos + 4 > this.b.length) throw new Error("eof");
    const v = ((this.b[this.pos] << 24) | (this.b[this.pos + 1] << 16) | (this.b[this.pos + 2] << 8) | this.b[this.pos + 3]) >>> 0;
    this.pos += 4;
    return v;
  }
  u64(): bigint {
    const hi = BigInt(this.u32());
    const lo = BigInt(this.u32());
    return (hi << 32n) | lo;
  }
  bytes(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.b.length) throw new Error("eof");
    const out = this.b.subarray(this.pos, this.pos + n);
    this.pos += n + ((4 - (n % 4)) % 4);
    return out;
  }
}

export type Scv =
  | { t: "u32"; v: number }
  | { t: "u64"; v: bigint }
  | { t: "i128"; v: bigint }
  | { t: "symbol"; v: string }
  | { t: "string"; v: string }
  | { t: "account"; v: Uint8Array }
  | { t: "map"; v: Map<string, Scv> }
  | { t: "bool"; v: boolean }
  | { t: "vec"; v: Scv[] }
  | { t: "other" };

export function readScv(r: Reader, depth = 0): Scv {
  if (depth > 8) throw new Error("deep");
  const d = r.u32();
  switch (d) {
    case 0: {
      const v = r.u32();
      if (v > 1) throw new Error("bool");
      return { t: "bool", v: v === 1 };
    }
    case 3:
      return { t: "u32", v: r.u32() };
    case 5:
      return { t: "u64", v: r.u64() };
    case 16: {
      const present = r.u32();
      if (!present) return { t: "vec", v: [] };
      const n = r.u32();
      if (n > 16) throw new Error("big vec");
      const arr: Scv[] = [];
      for (let i = 0; i < n; i++) arr.push(readScv(r, depth + 1));
      return { t: "vec", v: arr };
    }
    case 10: {
      const hi = BigInt.asIntN(64, r.u64());
      const lo = r.u64();
      return { t: "i128", v: (hi << 64n) | lo };
    }
    case 14: {
      const n = r.u32();
      return { t: "string", v: new TextDecoder().decode(r.bytes(n)) };
    }
    case 15: {
      const n = r.u32();
      return { t: "symbol", v: new TextDecoder().decode(r.bytes(n)) };
    }
    case 17: {
      const present = r.u32();
      const m = new Map<string, Scv>();
      if (!present) return { t: "map", v: m };
      const n = r.u32();
      if (n > 64) throw new Error("big map");
      for (let i = 0; i < n; i++) {
        const k = readScv(r, depth + 1);
        const v = readScv(r, depth + 1);
        if (k.t === "symbol" || k.t === "string") m.set(k.v, v);
      }
      return { t: "map", v: m };
    }
    case 18: {
      const kind = r.u32();
      if (kind === 0) {
        const pk = r.u32();
        const key = r.bytes(32);
        if (pk !== 0) return { t: "other" };
        return { t: "account", v: key };
      }
      r.bytes(32);
      return { t: "other" };
    }
    default:
      throw new Error("unsupported scval " + d);
  }
}

export function decodeScVal(b64: string): Scv | null {
  const bytes = b64ToBytes(b64);
  if (!bytes) return null;
  try {
    return readScv(new Reader(bytes));
  } catch {
    return null;
  }
}

/** Strkey (base32 + CRC16-XModem) for a 32-byte key with the given version byte. */
function encodeStrKey(version: number, raw: Uint8Array): string {
  const payload = new Uint8Array(35);
  payload[0] = version;
  payload.set(raw.subarray(0, 32), 1);
  const c = crc16(payload.subarray(0, 33));
  payload[33] = c & 0xff;
  payload[34] = c >> 8;
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of payload) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function encodeStellarAccount(raw: Uint8Array): string {
  const payload = new Uint8Array(35);
  payload[0] = 6 << 3;
  payload.set(raw.subarray(0, 32), 1);
  const c = crc16(payload.subarray(0, 33));
  payload[33] = c & 0xff;
  payload[34] = c >> 8;
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of payload) {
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

export interface DepositEvent {
  roundId: number;
  owner: string;
  amountStroops: bigint;
}

/** Parses a getEvents row; returns a deposit only for cash_deposited_event. */
export function parseDepositEvent(row: unknown): DepositEvent | null {
  if (!row || typeof row !== "object") return null;
  const e = row as Record<string, unknown>;
  if (e.inSuccessfulContractCall === false) return null;
  if (!Array.isArray(e.topic) || e.topic.length < 3 || typeof e.value !== "string") return null;
  const t0 = typeof e.topic[0] === "string" ? decodeScVal(e.topic[0]) : null;
  if (!t0 || t0.t !== "symbol" || t0.v !== "cash_deposited_event") return null;
  const t1 = typeof e.topic[1] === "string" ? decodeScVal(e.topic[1]) : null;
  const t2 = typeof e.topic[2] === "string" ? decodeScVal(e.topic[2]) : null;
  const val = decodeScVal(e.value);
  if (!t1 || t1.t !== "u32" || !t2 || t2.t !== "account" || !val || val.t !== "map") return null;
  const amt = val.v.get("amount");
  if (!amt || amt.t !== "i128" || amt.v <= 0n) return null;
  return { roundId: t1.v, owner: encodeStellarAccount(t2.v), amountStroops: amt.v };
}

/** Reads round_id from an initialized / new-round event value map, if present. */
export function parseRoundIdFromConfigEvent(row: unknown): number | null {
  if (!row || typeof row !== "object") return null;
  const e = row as Record<string, unknown>;
  if (!Array.isArray(e.topic) || typeof e.topic[0] !== "string" || typeof e.value !== "string") return null;
  const t0 = decodeScVal(e.topic[0]);
  if (!t0 || t0.t !== "symbol") return null;
  if (t0.v !== "new_round_started_event" && t0.v !== "initialized_event") return null;
  const val = decodeScVal(e.value);
  if (!val || val.t !== "map") return null;
  const rid = val.v.get("round_id");
  return rid && rid.t === "u32" ? rid.v : null;
}

export interface TxContractEvent {
  contractId: string | null;
  topic: Scv[];
  value: Scv;
}

/**
 * Decodes one base64 ContractEvent as returned by getTransaction events.contractEventsXdr.
 * Returns null for anything malformed, diagnostic, or using an unknown extension.
 */
export function decodeContractEvent(b64: unknown): TxContractEvent | null {
  if (typeof b64 !== "string" || b64.length > 20000) return null;
  const bytes = b64ToBytes(b64);
  if (!bytes) return null;
  try {
    const r = new Reader(bytes);
    if (r.u32() !== 0) return null; // ext v0 only
    const present = r.u32();
    let contractId: string | null = null;
    if (present === 1) contractId = encodeStrKey(2 << 3, r.bytes(32));
    else if (present !== 0) return null;
    if (r.u32() !== 1) return null; // CONTRACT event type only
    if (r.u32() !== 0) return null; // body v0 only
    const n = r.u32();
    if (n > 8) return null;
    const topic: Scv[] = [];
    for (let i = 0; i < n; i++) topic.push(readScv(r));
    const value = readScv(r);
    if (r.pos !== bytes.length) return null;
    return { contractId, topic, value };
  } catch {
    return null;
  }
}
