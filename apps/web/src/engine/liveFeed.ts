import type { AttackHistoryEntry } from "./attackHistory";
import type { RankTier } from "./constants";

const ADDRESS = /G[A-Z2-7]{55}/;

/**
 * A row from /api/auth?feed=1. The server tags each on-chain attack with whether the
 * signed-in viewer's own v2 enterprise was the defender (incoming) or attacker (outgoing).
 * Missing tags mean "not mine" (fail closed).
 */
export interface LiveFeedEntry extends AttackHistoryEntry {
  incoming: boolean;
  outgoing: boolean;
}

function feedTier(v: unknown): RankTier | null {
  return v === 1 || v === 2 || v === 3 || v === 4 || v === 5 ? v : null;
}

function feedLosses(v: unknown): AttackHistoryEntry["attackerLosses"] | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const ok = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 4_294_967_295;
  if (!ok(r.hitmen) || !ok(r.thugs) || !ok(r.bodyguards)) return null;
  return { hitmen: r.hitmen, thugs: r.thugs, bodyguards: r.bodyguards };
}

export function parseLiveFeed(v: unknown): LiveFeedEntry[] {
  if (!Array.isArray(v)) return [];
  const out: LiveFeedEntry[] = [];
  for (const item of v.slice(0, 100)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.timestamp !== "number" || !Number.isFinite(r.timestamp)) continue;
    if (typeof r.attackerName !== "string" || typeof r.defenderName !== "string") continue;
    if (ADDRESS.test(r.attackerName) || ADDRESS.test(r.defenderName) || ADDRESS.test(r.id)) continue;
    if (r.method !== "hack" && r.method !== "invade" && r.method !== "driveby") continue;
    if (typeof r.attackerWon !== "boolean") continue;
    if (typeof r.cashStolen !== "string" || !/^[0-9]{1,39}$/.test(r.cashStolen)) continue;
    const attackerTier = feedTier(r.attackerTier);
    const defenderTier = feedTier(r.defenderTier);
    const attackerLosses = feedLosses(r.attackerLosses);
    const defenderLosses = feedLosses(r.defenderLosses);
    const noLosses = () => ({ hitmen: 0, thugs: 0, bodyguards: 0 });
    out.push({
      id: r.id,
      timestamp: r.timestamp,
      attackerId: "feed-attacker",
      attackerName: r.attackerName.slice(0, 64),
      attackerTier: attackerTier ?? 1,
      defenderId: "feed-defender",
      defenderName: r.defenderName.slice(0, 64),
      defenderTier: defenderTier ?? 1,
      ...(attackerTier === null ? { attackerTierUnknown: true } : {}),
      ...(defenderTier === null ? { defenderTierUnknown: true } : {}),
      ...(attackerLosses === null ? { attackerLossesUnknown: true } : {}),
      ...(defenderLosses === null ? { defenderLossesUnknown: true } : {}),
      method: r.method,
      outcome: r.attackerWon ? "attacker_won" : "defender_held",
      usdcLootedStroops: BigInt(r.cashStolen),
      incoming: r.incoming === true && r.outgoing !== true,
      outgoing: r.outgoing === true,
      attackerLosses: attackerLosses ?? noLosses(),
      defenderLosses: defenderLosses ?? noLosses(),
    });
  }
  return out.sort((a, b) => b.timestamp - a.timestamp);
}

export interface LiveRevenge {
  /** Opaque rival id, identical to the ids in /api/auth?rivals=1. */
  id: string;
  expiresAt: number;
}

const RIVAL_ID = /^r_[A-Za-z0-9_-]{22}$/;

/**
 * Revenge rights from /api/auth?feed=1, read by the server from the contract's
 * get_pending_revenges for the signed-in player. Anything malformed is dropped (fail closed),
 * and rows carrying an address are rejected.
 */
export function parseLiveRevenges(v: unknown): LiveRevenge[] {
  if (!Array.isArray(v)) return [];
  const out: LiveRevenge[] = [];
  for (const item of v.slice(0, 64)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !RIVAL_ID.test(r.id)) continue;
    if (typeof r.expiresAt !== "number" || !Number.isSafeInteger(r.expiresAt) || r.expiresAt <= 0) continue;
    if ("attacker" in r || "address" in r || "owner" in r) continue;
    out.push({ id: r.id, expiresAt: r.expiresAt });
  }
  return out;
}

/** rival id -> revenge expiry, only for rivals currently listed and only while unexpired. */
export function liveRevengeMap(
  revenges: readonly LiveRevenge[],
  rivalIds: ReadonlySet<string> | null,
  nowSec: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of revenges) {
    if (!(r.expiresAt > nowSec)) continue;
    if (rivalIds && !rivalIds.has(r.id)) continue;
    if (!out[r.id] || r.expiresAt > out[r.id]) out[r.id] = r.expiresAt;
  }
  return out;
}

export interface LiveActivityRow {
  id: string;
  timestamp: number;
  kind: "info" | "success" | "danger" | "gold";
  title: string;
  detail: string;
}

const ACTIVITY_ADDRESS = /[GC][A-Z2-7]{55}/;

/** Validates the viewer's on-chain activity rows from /api/auth?feed=1. Malformed rows are dropped. */
export function parseLiveActivity(v: unknown): LiveActivityRow[] {
  if (!Array.isArray(v)) return [];
  const out: LiveActivityRow[] = [];
  for (const item of v.slice(0, 30)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || r.id.length > 96) continue;
    if (typeof r.timestamp !== "number" || !Number.isFinite(r.timestamp) || r.timestamp <= 0) continue;
    if (typeof r.title !== "string" || typeof r.detail !== "string") continue;
    if (ACTIVITY_ADDRESS.test(r.title) || ACTIVITY_ADDRESS.test(r.detail) || ACTIVITY_ADDRESS.test(r.id)) continue;
    const kind = r.kind === "success" || r.kind === "danger" || r.kind === "gold" ? r.kind : "info";
    out.push({
      id: r.id,
      timestamp: r.timestamp,
      kind,
      title: r.title.replace(/[<>]/g, "").slice(0, 48),
      detail: r.detail.replace(/[<>]/g, "").slice(0, 240),
    });
  }
  return out.sort((a, b) => b.timestamp - a.timestamp);
}
