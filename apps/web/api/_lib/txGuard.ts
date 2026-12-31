/**
 * Step 3 slice 2: Testnet-only guard and server-side Soroban transaction builder for
 * custodial accounts. No Stellar SDK dependency: minimal XDR encoding/decoding.
 *
 * Rules enforced here:
 * - Network passphrase must be exactly "Test SDF Network ; September 2015".
 * - Only the game contract or the Test USDC SAC may be invoked.
 * - Only allowlisted game functions may be called; the SAC is never invoked directly.
 * - The server builds every transaction from validated parameters. Client-supplied XDR is
 *   never accepted: any request carrying xdr/envelope/transaction fields is rejected.
 * - The acting account (owner/attacker/caller) is always the custodial account, never a
 *   client-supplied address.
 */

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const GAME_CONTRACT: string = "CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH";
export const LEGACY_V1_CONTRACT: string = "CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA";
export const TEST_USDC_SAC = "CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE";
export const ALLOWED_CONTRACTS: readonly string[] = [GAME_CONTRACT, TEST_USDC_SAC];
export const ALLOWED_FUNCTIONS = [
  "create_enterprise",
  "deposit_cash",
  "withdraw_cash",
  "lock_cash",
  "hire_units",
  "claim_bounty",
  "attack",
  "scout_enterprise",
  "get_my_enterprise", // read-only status check; never accepted from clients (parser has no case for it)
] as const;
export type AllowedFunction = (typeof ALLOWED_FUNCTIONS)[number];

/** Hard ceiling for any single USDC amount (stroops): 1,000 USDC. */
export const MAX_AMOUNT_STROOPS = 10_000_000_000n;
export const MAX_UNITS_PER_CALL = 1_000;
export const BASE_FEE = 100_000; // stroops; resource fee from simulation is added later
export const TX_TIMEOUT_SEC = 120;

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
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) return null;
  return Uint8Array.from(out);
}

function decodeStrKey(value: unknown, prefix: string, version: number): Uint8Array | null {
  if (typeof value !== "string" || value.length !== 56 || value[0] !== prefix) return null;
  const d = base32Decode(value);
  if (!d || d.length !== 35 || d[0] !== version) return null;
  const payload = d.subarray(0, 33);
  if ((d[33] | (d[34] << 8)) !== crc16(payload)) return null;
  return payload.subarray(1);
}

export function decodeAccountId(v: unknown): Uint8Array | null {
  return decodeStrKey(v, "G", 6 << 3);
}
export function decodeContractId(v: unknown): Uint8Array | null {
  return decodeStrKey(v, "C", 2 << 3);
}

export function isTestnetPassphrase(p: unknown): boolean {
  return p === TESTNET_PASSPHRASE;
}

// ------------------------------------------------------------------ XDR writer

class Writer {
  private parts: number[] = [];
  u32(v: number) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error("u32 range");
    this.parts.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }
  i32(v: number) {
    this.u32(v >>> 0);
  }
  u64(v: bigint) {
    if (v < 0n || v > 0xffffffffffffffffn) throw new Error("u64 range");
    this.u32(Number(v >> 32n));
    this.u32(Number(v & 0xffffffffn));
  }
  i64(v: bigint) {
    this.u64(BigInt.asUintN(64, v));
  }
  raw(b: Uint8Array) {
    for (const x of b) this.parts.push(x);
  }
  opaque(b: Uint8Array) {
    this.raw(b);
    for (let i = b.length % 4; i !== 0 && i < 4; i++) this.parts.push(0);
  }
  varOpaque(b: Uint8Array) {
    this.u32(b.length);
    this.opaque(b);
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

const te = new TextEncoder();

type ScArg =
  | { k: "account"; raw: Uint8Array }
  | { k: "string"; v: string }
  | { k: "symbol"; v: string }
  | { k: "i128"; v: bigint }
  | { k: "u32"; v: number }
  | { k: "unit_enum"; v: number } // contract enum unit variant: vec[symbol]
  | { k: "force"; hitmen: number; thugs: number; bodyguards: number };

function writeScArg(w: Writer, a: ScArg) {
  switch (a.k) {
    case "account":
      w.u32(18); // SCV_ADDRESS
      w.u32(0); // SC_ADDRESS_TYPE_ACCOUNT
      w.u32(0); // PUBLIC_KEY_TYPE_ED25519
      w.raw(a.raw);
      return;
    case "string":
      w.u32(14);
      w.varOpaque(te.encode(a.v));
      return;
    case "symbol":
      w.u32(15);
      w.varOpaque(te.encode(a.v));
      return;
    case "u32":
      w.u32(3);
      w.u32(a.v);
      return;
    case "i128": {
      w.u32(10);
      const u = BigInt.asUintN(128, a.v);
      w.u64(u >> 64n);
      w.u64(u & 0xffffffffffffffffn);
      return;
    }
    case "unit_enum":
      // soroban #[contracttype] unit-variant enum encodes as the u32 discriminant (seen on-chain)
      w.u32(3);
      w.u32(a.v);
      return;
    case "force":
      // struct UnitForce encodes as map keyed by field symbol, sorted: bodyguards, hitmen, thugs
      w.u32(17);
      w.u32(1);
      w.u32(3);
      for (const [name, v] of [["bodyguards", a.bodyguards], ["hitmen", a.hitmen], ["thugs", a.thugs]] as const) {
        w.u32(15);
        w.varOpaque(te.encode(name));
        w.u32(3);
        w.u32(v);
      }
      return;
  }
}

// Enum variant names by discriminant, filled per argument kind at build time.
const UNIT_TYPES: Record<number, string> = { 0: "Hitman", 1: "Thug", 2: "Bodyguard" };
const ATTACK_METHODS: Record<number, string> = { 0: "Hack", 1: "InvadeHq", 2: "DriveBy" };
const BOUNTY_REWARDS: Record<number, string> = { 0: "BonusTurns", 1: "AttackBoost", 2: "DefenseBoost" };

// ------------------------------------------------------------------ parameter validation

export type ValidatedAction = { fn: AllowedFunction; args: ScArg[] };
export type Validation = { ok: true; action: ValidatedAction } | { ok: false; error: string };

const FORBIDDEN_KEYS = ["xdr", "envelope", "envelope_xdr", "transaction", "tx", "tx_xdr", "signed_xdr", "signedXdr", "transactionXdr"];

function parseAmount(v: unknown): bigint | null {
  let n: bigint;
  if (typeof v === "string" && /^[0-9]{1,20}$/.test(v)) n = BigInt(v);
  else if (typeof v === "number" && Number.isSafeInteger(v)) n = BigInt(v);
  else return null;
  if (n <= 0n || n > MAX_AMOUNT_STROOPS) return null;
  return n;
}

function parseCount(v: unknown, max: number, min = 0): number | null {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return null;
  return v;
}

function parseEnum(v: unknown, names: Record<number, string>): number | null {
  if (typeof v === "number" && Number.isInteger(v) && v in names) return v;
  if (typeof v === "string") {
    for (const [k, n] of Object.entries(names)) if (n === v) return Number(k);
  }
  return null;
}

/**
 * Validates a client action request. "owner" is the custodial account public key (server-side).
 * Targets are given as G addresses resolved by the server (slice 3 resolves usernames).
 */
export function validateAction(owner: string, body: unknown): Validation {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Invalid request." };
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) {
    if (FORBIDDEN_KEYS.includes(k) || /xdr/i.test(k)) return { ok: false, error: "Client-supplied transactions are not accepted." };
  }
  if ("network" in b && !isTestnetPassphrase(b.network) && b.network !== "testnet" && b.network !== "TESTNET") {
    return { ok: false, error: "Only Stellar Testnet is supported." };
  }
  if ("network_passphrase" in b && !isTestnetPassphrase(b.network_passphrase)) return { ok: false, error: "Only Stellar Testnet is supported." };
  if ("contract" in b && (typeof b.contract !== "string" || !ALLOWED_CONTRACTS.includes(b.contract) || b.contract !== GAME_CONTRACT)) {
    return { ok: false, error: "Contract not allowed." };
  }
  const fn = b.action;
  if (typeof fn !== "string" || !(ALLOWED_FUNCTIONS as readonly string[]).includes(fn)) return { ok: false, error: "Action not allowed." };
  const me = decodeAccountId(owner);
  if (!me) return { ok: false, error: "Account unavailable." };
  const self: ScArg = { k: "account", raw: me };
  const p = (b.params && typeof b.params === "object" && !Array.isArray(b.params) ? b.params : {}) as Record<string, unknown>;
  for (const k of Object.keys(p)) if (/xdr/i.test(k)) return { ok: false, error: "Client-supplied transactions are not accepted." };

  switch (fn as AllowedFunction) {
    case "create_enterprise": {
      const name = p.name;
      if (typeof name !== "string" || !/^[A-Za-z0-9 _-]{3,32}$/.test(name)) return { ok: false, error: "Invalid enterprise name." };
      const amt = parseAmount(p.initial_deposit);
      if (amt === null) return { ok: false, error: "Invalid deposit amount." };
      return { ok: true, action: { fn: "create_enterprise", args: [self, { k: "string", v: name }, { k: "i128", v: amt }] } };
    }
    case "deposit_cash":
    case "withdraw_cash":
    case "lock_cash": {
      const amt = parseAmount(p.amount);
      if (amt === null) return { ok: false, error: "Invalid amount." };
      return { ok: true, action: { fn: fn as AllowedFunction, args: [self, { k: "i128", v: amt }] } };
    }
    case "hire_units": {
      const ut = parseEnum(p.unit_type, UNIT_TYPES);
      const n = parseCount(p.amount, MAX_UNITS_PER_CALL, 1);
      if (ut === null || n === null) return { ok: false, error: "Invalid hire request." };
      return { ok: true, action: { fn: "hire_units", args: [self, { k: "unit_enum", v: ut }, { k: "u32", v: n }], enumKind: "unit" } as ValidatedAction };
    }
    case "claim_bounty": {
      const r = parseEnum(p.reward, BOUNTY_REWARDS);
      if (r === null) return { ok: false, error: "Invalid bounty reward." };
      return { ok: true, action: { fn: "claim_bounty", args: [self, { k: "unit_enum", v: r }], enumKind: "bounty" } as ValidatedAction };
    }
    case "attack": {
      const def = decodeAccountId(p.defender);
      const m = parseEnum(p.method, ATTACK_METHODS);
      const f = (p.sent_units && typeof p.sent_units === "object" ? p.sent_units : {}) as Record<string, unknown>;
      const h = parseCount(f.hitmen ?? 0, MAX_UNITS_PER_CALL);
      const t = parseCount(f.thugs ?? 0, MAX_UNITS_PER_CALL);
      const g = parseCount(f.bodyguards ?? 0, MAX_UNITS_PER_CALL);
      if (!def || m === null || h === null || t === null || g === null || h + t + g === 0) return { ok: false, error: "Invalid attack." };
      if (p.defender === owner) return { ok: false, error: "Cannot attack yourself." };
      return {
        ok: true,
        action: { fn: "attack", args: [self, { k: "account", raw: def }, { k: "unit_enum", v: m }, { k: "force", hitmen: h, thugs: t, bodyguards: g }], enumKind: "method" } as ValidatedAction,
      };
    }
    case "scout_enterprise": {
      const target = decodeAccountId(p.target);
      const fee = parseAmount(p.fee_usdc);
      if (!target || fee === null) return { ok: false, error: "Invalid scout request." };
      if (p.target === owner) return { ok: false, error: "Cannot scout yourself." };
      return { ok: true, action: { fn: "scout_enterprise", args: [self, { k: "account", raw: target }, { k: "i128", v: fee }] } };
    }
  }
  return { ok: false, error: "Action not allowed." };
}

// ------------------------------------------------------------------ transaction building

export interface BuildInput {
  sourcePublicKey: string;
  sequence: bigint; // current account sequence; tx uses sequence + 1
  action: (ValidatedAction | { fn: "get_config" | "list_enterprises" | "get_tier_leaderboard"; args: [] } | { fn: "get_intel"; args: ScArg[] } | { fn: "get_pending_revenges"; args: ScArg[] }) & { enumKind?: "unit" | "bounty" | "method" };
  /** Optional override: ONLY permitted for LEGACY_V1_CONTRACT withdraw_cash / get_my_enterprise. */
  contractId?: string;
  networkPassphrase: string;
  nowSec: number;
  /** SorobanTransactionData XDR (base64) from simulation; omitted for the simulation request. */
  sorobanDataB64?: string;
  /** SorobanAuthorizationEntry XDR list (base64) from simulation. */
  authB64?: string[];
  fee?: number;
  /** Optional maxTime (unix seconds) -> PRECOND_TIME so an unsubmitted tx can never land later. */
  maxTimeSec?: number;
}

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
export function bytesToB64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

function writeAuth(w: Writer, authB64: string[] | undefined) {
  if (!authB64 || authB64.length === 0) {
    w.u32(0);
    return;
  }
  if (authB64.length > 8) throw new Error("too many auth entries");
  w.u32(authB64.length);
  for (const a of authB64) {
    const bytes = b64ToBytes(a);
    if (!bytes || bytes.length === 0 || bytes.length > 8192) throw new Error("bad auth");
    w.raw(bytes);
  }
}

/** Builds an unsigned TransactionEnvelope (ENVELOPE_TYPE_TX) for one invokeContract call. */
export function buildInvokeTransaction(input: BuildInput): string {
  if (!isTestnetPassphrase(input.networkPassphrase)) throw new Error("network not allowed");
  const src = decodeAccountId(input.sourcePublicKey);
  if (!src) throw new Error("bad source");
  const targetContractId = input.contractId ?? GAME_CONTRACT;
  const isLegacyAllowed =
    targetContractId === LEGACY_V1_CONTRACT &&
    (input.action.fn === "withdraw_cash" || input.action.fn === "get_my_enterprise");
  if (targetContractId !== GAME_CONTRACT && !isLegacyAllowed) throw new Error("contract not allowed");
  const contract = decodeContractId(targetContractId);
  if (!contract || (targetContractId === GAME_CONTRACT && !ALLOWED_CONTRACTS.includes(GAME_CONTRACT))) throw new Error("contract not allowed");
  // Read-only views can be built for simulation, but cannot be requested by clients or signed.
  const isReadOnlyView =
    input.action.fn === "get_config" ||
    input.action.fn === "list_enterprises" ||
    input.action.fn === "get_intel" ||
    input.action.fn === "get_tier_leaderboard" ||
    input.action.fn === "get_pending_revenges";
  if (!(ALLOWED_FUNCTIONS as readonly string[]).includes(input.action.fn) && !isReadOnlyView) throw new Error("function not allowed");
  const w = new Writer();
  w.u32(2); // ENVELOPE_TYPE_TX
  w.u32(0); // KEY_TYPE_ED25519
  w.raw(src);
  w.u32(input.fee ?? BASE_FEE);
  w.u64(input.sequence + 1n);
  if (input.maxTimeSec !== undefined) {
    if (!Number.isInteger(input.maxTimeSec) || input.maxTimeSec <= 0) throw new Error("bad maxTime");
    w.u32(1); // PRECOND_TIME
    w.u64(0n); // minTime
    w.u64(BigInt(input.maxTimeSec));
  } else {
    w.u32(0); // PRECOND_NONE
  }
  w.u32(0); // MEMO_NONE
  w.u32(1); // one operation
  w.u32(0); // no op source
  w.u32(24); // INVOKE_HOST_FUNCTION
  w.u32(0); // HOST_FUNCTION_TYPE_INVOKE_CONTRACT
  w.u32(1); // SC_ADDRESS_TYPE_CONTRACT
  w.raw(contract);
  w.varOpaque(te.encode(input.action.fn));
  w.u32(input.action.args.length);
  for (const a of input.action.args) writeScArg(w, a);
  writeAuth(w, input.authB64);
  // (no operation ext in TransactionV1)
  if (input.sorobanDataB64) {
    const sd = b64ToBytes(input.sorobanDataB64);
    if (!sd || sd.length > 16384) throw new Error("bad soroban data");
    w.u32(1);
    w.raw(sd);
  } else {
    w.u32(0);
  }
  w.u32(0); // signatures
  return bytesToB64(w.bytes());
}

// ------------------------------------------------------------------ guard on built envelopes

class Reader {
  pos = 0;
  constructor(public b: Uint8Array) {}
  u32(): number {
    if (this.pos + 4 > this.b.length) throw new Error("eof");
    const v = ((this.b[this.pos] << 24) | (this.b[this.pos + 1] << 16) | (this.b[this.pos + 2] << 8) | this.b[this.pos + 3]) >>> 0;
    this.pos += 4;
    return v;
  }
  skip(n: number) {
    if (this.pos + n > this.b.length) throw new Error("eof");
    this.pos += n;
  }
  varOpaque(): Uint8Array {
    const n = this.u32();
    if (n > 1024) throw new Error("long");
    const out = this.b.subarray(this.pos, this.pos + n);
    this.skip(n + ((4 - (n % 4)) % 4));
    return out;
  }
  raw(n: number): Uint8Array {
    const out = this.b.subarray(this.pos, this.pos + n);
    this.skip(n);
    return out;
  }
}

function hex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

export interface EnvelopeSummary {
  source: string;
  contract: string;
  fn: string;
}

/**
 * Final check before signing: re-parses the envelope the server built and confirms it is a
 * single invoke of an allowlisted function on the game contract by the expected source.
 * Returns null if anything is unexpected.
 */
export function inspectEnvelopeForSigning(envelopeB64: unknown, expectedSource: string, networkPassphrase: unknown, expectedContractId: string = GAME_CONTRACT): EnvelopeSummary | null {
  if (!isTestnetPassphrase(networkPassphrase)) return null;
  if (typeof envelopeB64 !== "string" || envelopeB64.length > 65536) return null;
  const b = b64ToBytes(envelopeB64);
  const expected = decodeAccountId(expectedSource);
  if (!b || !expected) return null;
  try {
    const r = new Reader(b);
    if (r.u32() !== 2) return null;
    if (r.u32() !== 0) return null;
    const src = r.raw(32);
    if (hex(src) !== hex(expected)) return null;
    r.u32(); // fee
    r.skip(8); // seq
    const pre = r.u32();
    if (pre === 1) r.skip(16); // PRECOND_TIME
    else if (pre !== 0) return null;
    if (r.u32() !== 0) return null; // memo none
    if (r.u32() !== 1) return null; // exactly one op
    if (r.u32() !== 0) return null; // no op source
    if (r.u32() !== 24) return null; // invoke host function
    if (r.u32() !== 0) return null; // invoke contract
    if (r.u32() !== 1) return null; // contract address
    const cid = r.raw(32);
    const isLegacyTarget = expectedContractId === LEGACY_V1_CONTRACT && expectedContractId !== GAME_CONTRACT;
    if (expectedContractId !== GAME_CONTRACT && !isLegacyTarget) return null;
    const target = decodeContractId(expectedContractId);
    if (!target || hex(cid) !== hex(target)) return null;
    const fn = new TextDecoder("utf-8", { fatal: true }).decode(r.varOpaque());
    if (isLegacyTarget) {
      if (fn !== "withdraw_cash") return null;
    } else if (!(ALLOWED_FUNCTIONS as readonly string[]).includes(fn)) {
      return null;
    }
    return { source: expectedSource, contract: expectedContractId, fn };
  } catch {
    return null;
  }
}

/** Transaction signature base: SHA-256(SHA-256(passphrase) || ENVELOPE_TYPE_TX || tx). */
export async function transactionSignatureBase(envelopeB64: string, networkPassphrase: string): Promise<Uint8Array | null> {
  if (!isTestnetPassphrase(networkPassphrase)) return null;
  const env = b64ToBytes(envelopeB64);
  if (!env || env.length < 8) return null;
  const networkId = new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(networkPassphrase)));
  const sigCount = ((env[env.length - 4] << 24) | (env[env.length - 3] << 16) | (env[env.length - 2] << 8) | env[env.length - 1]) >>> 0;
  if (sigCount !== 0) return null; // only unsigned envelopes are signed here
  const tx = env.subarray(4, env.length - 4);
  const payload = new Uint8Array(36 + tx.length);
  payload.set(networkId, 0);
  payload[35] = 2; // ENVELOPE_TYPE_TX
  payload.set(tx, 36);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", payload));
}
