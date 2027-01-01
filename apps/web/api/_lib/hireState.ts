/** Read-only decoding of the signed-in player's hiring resources. Never signs or submits. */
import {
  buildInvokeTransaction, decodeAccountId, TESTNET_PASSPHRASE, b64ToBytes,
} from "./txGuard.js";
import { rivalId } from "./rivalTargets.js";

type Rpc = (fetchImpl: typeof fetch, method: string, params: unknown) => Promise<Record<string, unknown> | null>;
type Value = null | number | bigint | boolean | string | Uint8Array | Map<string, Value> | Value[];

class Reader {
  pos = 0;
  b: Uint8Array;
  view: DataView;
  constructor(b: Uint8Array) {
    this.b = b;
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  take(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.b.length) throw new Error("eof");
    const v = this.b.subarray(this.pos, this.pos + n);
    this.pos += n;
    return v;
  }
  u32(): number {
    const p = this.pos;
    this.take(4);
    return this.view.getUint32(p);
  }
  u64(): bigint {
    const p = this.pos;
    this.take(8);
    return this.view.getBigUint64(p);
  }
  i64(): bigint {
    return BigInt.asIntN(64, this.u64());
  }
  bytes(): Uint8Array {
    const n = this.u32();
    const v = this.take(n);
    this.take((4 - (n % 4)) % 4);
    return v;
  }
}

function read(r: Reader, depth = 0): Value {
  if (depth > 6) throw new Error("deep");
  switch (r.u32()) {
    case 0: {
      const v = r.u32();
      if (v > 1) throw new Error("bool");
      return v === 1;
    }
    case 1: return null;
    case 3: return r.u32();
    case 5: {
      const n = r.u64();
      if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("time");
      return Number(n);
    }
    case 10: {
      const hi = r.i64();
      const lo = r.u64();
      return (hi << 64n) | lo;
    }
    case 14:
    case 15: return new TextDecoder().decode(r.bytes());
    case 16: {
      if (r.u32() !== 1) throw new Error("vec");
      const n = r.u32();
      if (n > 500) throw new Error("big vec");
      const arr: Value[] = [];
      for (let i = 0; i < n; i++) arr.push(read(r, depth + 1));
      return arr;
    }
    case 17: {
      if (r.u32() !== 1) throw new Error("map");
      const n = r.u32();
      if (n > 64) throw new Error("big map");
      const m = new Map<string, Value>();
      for (let i = 0; i < n; i++) {
        const k = read(r, depth + 1);
        const v = read(r, depth + 1);
        if (typeof k !== "string" || m.has(k)) throw new Error("key");
        m.set(k, v);
      }
      return m;
    }
    case 18: {
      const kind = r.u32();
      if (kind === 0) {
        if (r.u32() !== 0) throw new Error("account");
        return r.take(32);
      }
      if (kind === 1) return r.take(32);
      throw new Error("address");
    }
    default: throw new Error("unsupported");
  }
}

export function decodeHireMap(xdr: unknown): Map<string, Value> | null {
  if (typeof xdr !== "string" || xdr.length > 16384) return null;
  try {
    const bytes = b64ToBytes(xdr);
    if (!bytes) return null;
    const r = new Reader(bytes);
    const v = read(r);
    return v instanceof Map && r.pos === bytes.length ? v : null;
  } catch {
    return null;
  }
}

function resultMap(sim: Record<string, unknown> | null): Map<string, Value> | null {
  if (!sim || typeof sim.error === "string" || !Array.isArray(sim.results)) return null;
  const first = sim.results[0] as Record<string, unknown> | undefined;
  return decodeHireMap(first?.xdr);
}

export async function readHireState(
  fetchImpl: typeof fetch,
  rpc: Rpc,
  publicKey: string,
  sequence: bigint,
  nowMs: number,
  horizonUrl: string
) {
  const me = decodeAccountId(publicKey);
  if (!me) return null;
  const nowSec = Math.floor(nowMs / 1000);
  const base = { sourcePublicKey: publicKey, sequence, networkPassphrase: TESTNET_PASSPHRASE, nowSec, maxTimeSec: nowSec + 60 };
  const [entSim, cfgSim, latest] = await Promise.all([
    rpc(fetchImpl, "simulateTransaction", { transaction: buildInvokeTransaction({ ...base, action: { fn: "get_my_enterprise", args: [{ k: "account", raw: me }] } }) }),
    rpc(fetchImpl, "simulateTransaction", { transaction: buildInvokeTransaction({ ...base, action: { fn: "get_config", args: [] } }) }),
    rpc(fetchImpl, "getLatestLedger", {}),
  ]);
  // Bot Thief cash is read below, after config reveals its address.
  const ent = resultMap(entSim);
  const cfg = resultMap(cfgSim);
  if (!ent || !cfg || !entSim) return null;
  let botCash = "0";
  const bot = cfg.get("bot_thief");
  if (bot instanceof Uint8Array && bot.length === 32) {
    const botSim = await rpc(fetchImpl, "simulateTransaction", {
      transaction: buildInvokeTransaction({
        ...base,
        sourcePublicKey: publicKey,
        action: { fn: "get_my_enterprise", args: [{ k: "account", raw: bot }] },
      }),
    });
    const botEnt = resultMap(botSim);
    const bc = botEnt?.get("cash");
    if (typeof bc === "bigint" && bc >= 0n) botCash = bc.toString();
  }
  const ledger = entSim.latestLedger;
  if (typeof ledger !== "number" || !Number.isSafeInteger(ledger) || ledger <= 0) return null;

  let ledgerTime: number | null = null;
  const latestTime = typeof latest?.closeTime === "string" && /^[0-9]+$/.test(latest.closeTime) ? Number(latest.closeTime) : NaN;
  const latestSeq = typeof latest?.sequence === "number" ? latest.sequence : NaN;
  if (latestSeq === ledger && Number.isSafeInteger(latestTime)) {
    ledgerTime = latestTime;
  } else {
    try {
      const r = await fetchImpl(horizonUrl + "/ledgers/" + ledger, { headers: { Accept: "application/json" } });
      if (r.ok) {
        const d = (await r.json()) as { sequence?: unknown; closed_at?: unknown };
        if (d.sequence === ledger && typeof d.closed_at === "string") {
          const ms = Date.parse(d.closed_at);
          if (Number.isFinite(ms)) ledgerTime = Math.floor(ms / 1000);
        }
      }
    } catch {
      // Use an earlier confirmed ledger below, or fail closed.
    }
    if (ledgerTime === null && latestSeq < ledger && Number.isSafeInteger(latestTime)) ledgerTime = latestTime;
  }
  if (ledgerTime === null) return null;

  const num = (m: Map<string, Value>, k: string): number => {
    const v = m.get(k);
    if (typeof v !== "number") throw new Error("field");
    return v;
  };
  const cash = (m: Map<string, Value>, k: string): string => {
    const v = m.get(k);
    if (typeof v !== "bigint" || v < 0n) throw new Error("field");
    return v.toString();
  };
  try {
    const owner = ent.get("owner");
    if (!(owner instanceof Uint8Array) || owner.length !== me.length || !owner.every((v, i) => v === me[i])) return null;
    const roundId = num(ent, "round_id");
    if (roundId !== num(cfg, "round_id")) return null;
    const settled = ent.get("settled");
    if (typeof settled !== "boolean") return null;
    return {
      turns: num(ent, "turns"),
      pendingBonusTurns: num(ent, "pending_bonus_turns"),
      lastTurnTs: num(ent, "last_turn_ts"),
      ledgerTime,
      roundId,
      roundEnd: num(cfg, "round_end"),
      cash: cash(ent, "cash"),
      lockedCash: cash(ent, "locked_cash"),
      hireUsdcCost: cash(cfg, "hire_usdc_cost"),
      settled,
      hitmen: num(ent, "hitmen"),
      thugs: num(ent, "thugs"),
      bodyguards: num(ent, "bodyguards"),
      wins: num(ent, "wins"),
      losses: num(ent, "losses"),
      protectionUntil: num(ent, "protection_until"),
      peakPower: num(ent, "peak_power"),
      attackBoostUntil: num(ent, "attack_boost_until"),
      defenseBoostUntil: num(ent, "defense_boost_until"),
      roundStart: num(cfg, "round_start"),
      bountyPool: cash(cfg, "bounty_pool"),
      botThiefStash: botCash,
      name: typeof ent.get("name") === "string" ? (ent.get("name") as string) : "",
    };
  } catch {
    return null;
  }
}

export interface PublicRival {
  id: string;
  name: string;
  rankTier: number;
  protectionUntil: number;
  wins: number;
  losses: number;
  settled: boolean;
  shielded: boolean;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Public syndicate list. Owner addresses are used only to drop the viewer and are never returned. */
export async function readPublicRivals(
  fetchImpl: typeof fetch,
  rpc: Rpc,
  viewerPublicKey: string,
  sequence: bigint,
  nowMs: number,
  key: Uint8Array | null = null,
) {
  const viewer = decodeAccountId(viewerPublicKey);
  if (!viewer) return null;
  const nowSec = Math.floor(nowMs / 1000);
  const base = { sourcePublicKey: viewerPublicKey, sequence, networkPassphrase: TESTNET_PASSPHRASE, nowSec, maxTimeSec: nowSec + 60 };
  const [listSim, cfgSim] = await Promise.all([
    rpc(fetchImpl, "simulateTransaction", { transaction: buildInvokeTransaction({ ...base, action: { fn: "list_enterprises", args: [] } }) }),
    rpc(fetchImpl, "simulateTransaction", { transaction: buildInvokeTransaction({ ...base, action: { fn: "get_config", args: [] } }) }),
  ]);
  if (!listSim || typeof listSim.error === "string" || !Array.isArray(listSim.results)) return null;
  const first = listSim.results[0] as Record<string, unknown> | undefined;
  if (typeof first?.xdr !== "string") return null;
  let list: Value;
  try {
    const bytes = b64ToBytes(first.xdr);
    if (!bytes) return null;
    const r = new Reader(bytes);
    list = read(r);
    if (r.pos !== bytes.length) return null;
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const cfg = resultMap(cfgSim);
  if (!cfg) return null;
  const roundEnd = cfg.get("round_end");
  const roundId = cfg.get("round_id");
  if (typeof roundEnd !== "number" || typeof roundId !== "number") return null;
  const rivals: PublicRival[] = [];
  const names = new Map<string, string>();
  const tiers = new Map<string, number>();
  const owners = new Map<string, boolean>();
  let i = 0;
  for (const item of list) {
    if (!(item instanceof Map)) return null;
    const owner = item.get("owner");
    const name = item.get("name");
    const rankTier = item.get("rank_tier");
    const protectionUntil = item.get("protection_until");
    const wins = item.get("wins");
    const losses = item.get("losses");
    const settled = item.get("settled");
    if (!(owner instanceof Uint8Array) || typeof name !== "string" || typeof rankTier !== "number" || typeof protectionUntil !== "number" || typeof wins !== "number" || typeof losses !== "number" || typeof settled !== "boolean") return null;
    i++;
    const address = encodeAccount(owner);
    if (owners.has(address) || item.get("round_id") !== roundId) return null;
    names.set(address, name.slice(0, 64));
    if (Number.isInteger(rankTier) && rankTier >= 1 && rankTier <= 5) tiers.set(address, rankTier);
    owners.set(address, settled);
    if (sameBytes(owner, viewer)) continue;
    const shielded = nowSec < protectionUntil && nowSec < roundEnd - 86400;
    rivals.push({
      id: key ? await rivalId(key, roundId, address) : "",
      name: name.slice(0, 64),
      rankTier,
      protectionUntil,
      wins,
      losses,
      settled,
      shielded,
    });
  }
  return { rivals, roundEnd, now: nowSec, names, tiers, owners, roundId };
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function encodeAccount(raw: Uint8Array): string {
  const payload = new Uint8Array(35);
  payload[0] = 6 << 3;
  payload.set(raw.subarray(0, 32), 1);
  let crc = 0;
  for (const b of payload.subarray(0, 33)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  payload[33] = crc & 0xff;
  payload[34] = crc >> 8;
  let bits = 0, value = 0, out = "";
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

export interface LiveIntel {
  defensePower: number;
  cash: string;
  revealedAt: number;
  source: "scout" | "attack";
}

export function mapLiveIntel(xdr: unknown, targetAddress: string, nowSec: number, roundEnd: number): LiveIntel | null {
  if (nowSec >= roundEnd) return null;
  const m = decodeHireMap(xdr);
  if (!m) return null;
  const target = m.get("target");
  const defense = m.get("defense_power");
  const cash = m.get("cash");
  const at = m.get("revealed_at_ts");
  const source = m.get("source");
  if (!(target instanceof Uint8Array) || encodeAccount(target) !== targetAddress) return null;
  if (typeof defense !== "number" || !Number.isSafeInteger(defense) || defense < 0) return null;
  if (typeof cash !== "bigint" || cash < 0n) return null;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0 || at >= roundEnd) return null;
  if (source !== 0 && source !== 1) return null;
  return { defensePower: defense, cash: cash.toString(), revealedAt: at, source: source === 0 ? "scout" : "attack" };
}

/** Only the authenticated viewer's own contract intel is read. */
export async function attachLiveIntel(
  fetchImpl: typeof fetch,
  rpc: Rpc,
  viewer: string,
  sequence: bigint,
  nowMs: number,
  listed: NonNullable<Awaited<ReturnType<typeof readPublicRivals>>>,
  key: Uint8Array,
  onlyId?: string,
): Promise<(PublicRival & { intel: LiveIntel | null })[]> {
  const nowSec = Math.floor(nowMs / 1000);
  const me = decodeAccountId(viewer);
  if (!me) throw new Error("viewer");
  const byId = new Map<string, string>();
  for (const owner of listed.owners.keys()) {
    if (owner !== viewer) byId.set(await rivalId(key, listed.roundId, owner), owner);
  }
  const selected = onlyId === undefined ? listed.rivals : listed.rivals.filter(r => r.id === onlyId);
  if (onlyId !== undefined && (selected.length !== 1 || !byId.has(onlyId))) throw new RivalIntelUnavailable();
  const out = selected.map(r => ({ ...r, intel: null as LiveIntel | null }));
  if (nowSec >= listed.roundEnd) return out;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, out.length) }, async () => {
    while (next < out.length) {
      const row = out[next++];
      const owner = byId.get(row.id);
      const target = owner ? decodeAccountId(owner) : null;
      if (!owner || !target) continue;
      try {
        const sim = await rpc(fetchImpl, "simulateTransaction", {
          transaction: buildInvokeTransaction({
            sourcePublicKey: viewer, sequence, networkPassphrase: TESTNET_PASSPHRASE,
            nowSec, maxTimeSec: nowSec + 60,
            action: { fn: "get_intel", args: [{ k: "account", raw: me }, { k: "account", raw: target }] },
          }),
        });
        if (!sim || sim.error || !Array.isArray(sim.results)) continue;
        const first = sim.results[0] as Record<string, unknown> | undefined;
        row.intel = mapLiveIntel(first?.xdr, owner, nowSec, listed.roundEnd);
      } catch {
        // Keep this rival hidden if its intel cannot be read.
      }
    }
  }));
  return out;
}

export class RivalIntelUnavailable extends Error {}

/** Decode only the confirmed scout transaction's return value. */
export function decodeScoutResult(xdr: unknown): { success: boolean; defensePower?: number; cash?: string } | null {
  const m = decodeHireMap(xdr);
  if (!m || typeof m.get("success") !== "boolean") return null;
  if (m.get("success") === false) return { success: false };
  const defense = m.get("revealed_defense_power");
  const cash = m.get("revealed_cash");
  if (typeof defense !== "number" || typeof cash !== "bigint" || defense < 0 || cash < 0n) return null;
  return { success: true, defensePower: defense, cash: cash.toString() };
}


export interface DecodedTierLeaderboard {
  tier: number;
  weightBps: number;
  estimatedPrizeUsdc: bigint;
  leaders: { name: string; strategyScore: bigint; peakTier: number }[];
}

/** Decodes Vec<TierLeaderboardView> from get_tier_leaderboard simulation XDR. Strips owner addresses. */
export function decodeTierLeaderboard(xdr: unknown): DecodedTierLeaderboard[] | null {
  if (typeof xdr !== "string" || xdr.length > 65536) return null;
  try {
    const bytes = b64ToBytes(xdr);
    if (!bytes) return null;
    const r = new Reader(bytes);
    const v = read(r);
    if (!Array.isArray(v) || r.pos !== bytes.length) return null;
    const out: DecodedTierLeaderboard[] = [];
    for (const item of v) {
      if (!(item instanceof Map)) continue;
      const tier = item.get("tier");
      const weightBps = item.get("weight_bps");
      const est = item.get("estimated_prize_usdc");
      const rawLeaders = item.get("leaders");
      if (typeof tier !== "number") continue;
      const leaders: DecodedTierLeaderboard["leaders"] = [];
      if (Array.isArray(rawLeaders)) {
        for (const entry of rawLeaders) {
          if (!(entry instanceof Map)) continue;
          const name = entry.get("name");
          const score = entry.get("strategy_score");
          const peakTier = entry.get("peak_tier");
          leaders.push({
            name: typeof name === "string" ? name : "Syndicate",
            strategyScore: typeof score === "bigint" ? score : 0n,
            peakTier: typeof peakTier === "number" ? peakTier : tier,
          });
        }
      }
      out.push({
        tier,
        weightBps: typeof weightBps === "number" ? weightBps : 0,
        estimatedPrizeUsdc: typeof est === "bigint" ? est : 0n,
        leaders,
      });
    }
    return out;
  } catch {
    return null;
  }
}

export interface PendingRevengeRow {
  /** Attacker account (G...), used only server-side to derive the opaque rival id. Never returned to clients. */
  attacker: string;
  expiresAt: number;
}

/** Decodes Vec<PendingRevenge> ({ attacker: Address, expires_at: u64 }) from get_pending_revenges. Null if malformed. */
export function decodePendingRevenges(xdr: unknown): PendingRevengeRow[] | null {
  if (typeof xdr !== "string" || xdr.length > 16384) return null;
  try {
    const bytes = b64ToBytes(xdr);
    if (!bytes) return null;
    const r = new Reader(bytes);
    const v = read(r);
    if (r.pos !== bytes.length || !Array.isArray(v) || v.length > 64) return null;
    const out: PendingRevengeRow[] = [];
    for (const item of v) {
      if (!(item instanceof Map)) return null;
      const attacker = item.get("attacker");
      const expiresAt = item.get("expires_at");
      if (!(attacker instanceof Uint8Array) || attacker.length !== 32) return null;
      if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt < 0) return null;
      out.push({ attacker: encodeAccount(attacker), expiresAt });
    }
    return out;
  } catch {
    return null;
  }
}

export interface PublicRevenge {
  /** Opaque, round-scoped rival id (same ids as /api/auth?rivals=1). */
  id: string;
  expiresAt: number;
}

/**
 * Maps the contract's pending revenges for the viewer to opaque rival ids.
 * Only rivals listed in the current round are kept; the latest expiry wins per rival.
 */
export async function publicRevenges(
  rows: PendingRevengeRow[],
  listed: { owners: Map<string, boolean>; roundId: number; now: number },
  viewer: string,
  key: Uint8Array,
): Promise<PublicRevenge[]> {
  const byId = new Map<string, number>();
  for (const row of rows.slice(0, 64)) {
    if (!(row.expiresAt > listed.now)) continue;
    if (row.attacker === viewer || !listed.owners.has(row.attacker)) continue;
    const id = await rivalId(key, listed.roundId, row.attacker);
    const prev = byId.get(id) ?? 0;
    if (row.expiresAt > prev) byId.set(id, row.expiresAt);
  }
  return [...byId.entries()].map(([id, expiresAt]) => ({ id, expiresAt }));
}

/** Read-only simulation of get_pending_revenges(viewer). Null when unavailable. */
export async function readPendingRevenges(
  rpc: Rpc,
  fetchImpl: typeof fetch,
  viewerPublicKey: string,
  sequence: bigint,
  nowMs: number,
): Promise<PendingRevengeRow[] | null> {
  const me = decodeAccountId(viewerPublicKey);
  if (!me) return null;
  const nowSec = Math.floor(nowMs / 1000);
  try {
    const sim = await rpc(fetchImpl, "simulateTransaction", {
      transaction: buildInvokeTransaction({
        sourcePublicKey: viewerPublicKey, sequence, networkPassphrase: TESTNET_PASSPHRASE,
        nowSec, maxTimeSec: nowSec + 60,
        action: { fn: "get_pending_revenges", args: [{ k: "account", raw: me }] },
      }),
    });
    if (!sim || typeof sim.error === "string" || !Array.isArray(sim.results)) return null;
    const first = sim.results[0] as Record<string, unknown> | undefined;
    return decodePendingRevenges(first?.xdr);
  } catch {
    return null;
  }
}
