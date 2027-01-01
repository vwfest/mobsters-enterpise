import { isJudgesPath } from "./judgesDemo";
import { TESTNET_MANIFEST } from "./testnet";
import { filterRemotePresence, parsePresenceTime } from "./remotePresenceFilter";
import type { RankTier } from "./constants";
import type { AttackHistoryEntry } from "./attackHistory";
import {
  formatRelativeActivity,
  currentPresenceTime,
  statusFromAge,
  type PresenceEntry,
  type PresenceStatus,
  type PresenceView,
} from "./presence";

export type SyncStatus = "live" | "local";
export type NetworkMode = "testnet" | "sandbox";

export const REMOTE_SYNC_INTERVAL_MS = 30_000;
const MAX_REMOTE_ATTACKS = 100;

export interface RemotePresencePlayer {
  player_id: string;
  enterprise_name: string;
  rank_tier: RankTier;
  network_mode: NetworkMode;
  last_seen_at: string;
}

export interface RemoteAttackRecord {
  id: string;
  occurred_at: string;
  attacker_id: string;
  attacker_name: string;
  attacker_tier: RankTier;
  defender_id: string;
  defender_name: string;
  defender_tier: RankTier;
  method: "hack" | "invade" | "driveby";
  outcome: "attacker_won" | "defender_held";
  usdc_looted_stroops: number | string;
  attacker_losses: { hitmen?: number; thugs?: number; bodyguards?: number };
  defender_losses: { hitmen?: number; thugs?: number; bodyguards?: number };
  network_mode: NetworkMode;
  tx_hash: string | null;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function defaultFetch(): FetchLike | null {
  // Defense in depth: the judges demo never reads or writes live feeds.
  if (isJudgesPath()) return null;
  return typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null;
}

function clampTier(v: unknown): RankTier {
  const n = typeof v === "number" ? Math.round(v) : 1;
  if (n <= 1) return 1;
  if (n >= 5) return 5;
  return n as RankTier;
}

function sanitizeIdForApi(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  return cleaned.length >= 3 ? cleaned : `me_${cleaned}`.padEnd(3, "0");
}

function parseRemoteAttack(raw: unknown, wallClockOffset: number): AttackHistoryEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length < 3 || r.id.length > 80) return null;
  if (typeof r.attacker_id !== "string" || typeof r.defender_id !== "string") return null;
  if (r.attacker_id === r.defender_id) return null;
  if (typeof r.attacker_name !== "string" || typeof r.defender_name !== "string") return null;
  if (r.method !== "hack" && r.method !== "invade" && r.method !== "driveby") return null;
  if (r.outcome !== "attacker_won" && r.outcome !== "defender_held") return null;
  const occurredMs = typeof r.occurred_at === "string" ? Date.parse(r.occurred_at) : Number.NaN;
  if (Number.isNaN(occurredMs)) return null;

  let loot = 0n;
  try {
    const rawLoot = r.usdc_looted_stroops;
    if (typeof rawLoot === "number" && Number.isInteger(rawLoot) && rawLoot >= 0) {
      loot = BigInt(rawLoot);
    } else if (typeof rawLoot === "string" && /^[0-9]+$/.test(rawLoot)) {
      loot = BigInt(rawLoot);
    }
  } catch {
    loot = 0n;
  }

  const normForce = (f: unknown) => {
    const obj = f && typeof f === "object" && !Array.isArray(f) ? (f as Record<string, unknown>) : {};
    const n = (v: unknown) =>
      typeof v === "number" && Number.isInteger(v) && v >= 0 ? Math.min(v, 1_000_000) : 0;
    return { hitmen: n(obj.hitmen), thugs: n(obj.thugs), bodyguards: n(obj.bodyguards) };
  };

  return {
    id: r.id,
    timestamp: Math.floor(occurredMs / 1000) + wallClockOffset,
    attackerId: r.attacker_id,
    attackerName: r.attacker_name.trim().slice(0, 48),
    attackerTier: clampTier(r.attacker_tier),
    defenderId: r.defender_id,
    defenderName: r.defender_name.trim().slice(0, 48),
    defenderTier: clampTier(r.defender_tier),
    method: r.method,
    outcome: r.outcome,
    usdcLootedStroops: loot,
    attackerLosses: normForce(r.attacker_losses),
    defenderLosses: normForce(r.defender_losses),
  };
}

export async function postPresenceHeartbeat(
  payload: {
    player_id: string;
    enterprise_name: string;
    rank_tier: RankTier;
    network_mode: NetworkMode;
  },
  fetchImpl?: FetchLike
): Promise<{ ok: boolean; mode: SyncStatus }> {
  const fn = fetchImpl ?? defaultFetch();
  if (!fn) return { ok: false, mode: "local" };
  try {
    const res = await fn("/api/presence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        player_id: sanitizeIdForApi(payload.player_id),
        enterprise_name: payload.enterprise_name.replace(/[<>]/g, "").trim().slice(0, 48) || "Syndicate",
        rank_tier: clampTier(payload.rank_tier),
        network_mode: payload.network_mode,
        contract_id: TESTNET_MANIFEST.contractId,
      }),
    });
    if (!res.ok) return { ok: false, mode: "local" };
    const data = (await res.json()) as { configured?: boolean; mode?: string };
    return { ok: true, mode: data.configured && data.mode === "live" ? "live" : "local" };
  } catch {
    return { ok: false, mode: "local" };
  }
}

export async function fetchRemotePresence(
  fetchImpl?: FetchLike
): Promise<{ mode: SyncStatus; players: RemotePresencePlayer[] }> {
  const fn = fetchImpl ?? defaultFetch();
  if (!fn) return { mode: "local", players: [] };
  try {
    const res = await fn("/api/presence", { method: "GET", headers: { Accept: "application/json" } });
    if (!res.ok) return { mode: "local", players: [] };
    const data = (await res.json()) as {
      configured?: boolean; mode?: string; players?: unknown; contract_id?: unknown; server_time?: unknown;
    };
    if (!data || !data.configured || data.mode !== "live") return { mode: "local", players: [] };
    // Fail closed for an unscoped or legacy response.
    if (data.contract_id !== TESTNET_MANIFEST.contractId) return { mode: "live", players: [] };
    const serverNow = parsePresenceTime(data.server_time);
    if (serverNow === null) return { mode: "live", players: [] };
    const clientNow = Date.now();
    // Use the server clock for freshness, then translate to the browser clock so later
    // UI ticks expire players correctly even when the two clocks differ.
    const players = filterRemotePresence(data.players, serverNow)
      .filter((p) => /^p_[A-Za-z0-9_-]{22}$/.test(p.player_id))
      .map((p) => {
        const age = serverNow - Date.parse(p.last_seen_at);
        return { ...p, last_seen_at: new Date(clientNow - age).toISOString() };
      });
    return { mode: "live", players };
  } catch {
    return { mode: "local", players: [] };
  }
}

export async function postAttackRecord(
  entry: AttackHistoryEntry,
  networkMode: NetworkMode,
  wallClockOffset: number,
  txHash?: string | null,
  fetchImpl?: FetchLike
): Promise<{ ok: boolean; mode: SyncStatus }> {
  const fn = fetchImpl ?? defaultFetch();
  if (!fn) return { ok: false, mode: "local" };
  const attackerId = sanitizeIdForApi(entry.attackerId);
  const defenderId = sanitizeIdForApi(entry.defenderId);
  if (attackerId === defenderId) return { ok: false, mode: "local" };

  const occurredMs = Math.max(1_700_000_000_000, (entry.timestamp - wallClockOffset) * 1000);
  try {
    const res = await fn("/api/attacks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: sanitizeIdForApi(entry.id),
        occurred_at: new Date(occurredMs).toISOString(),
        attacker_id: attackerId,
        attacker_name: entry.attackerName.replace(/[<>]/g, "").trim().slice(0, 48) || "Attacker",
        attacker_tier: clampTier(entry.attackerTier),
        defender_id: defenderId,
        defender_name: entry.defenderName.replace(/[<>]/g, "").trim().slice(0, 48) || "Defender",
        defender_tier: clampTier(entry.defenderTier),
        method: entry.method,
        outcome: entry.outcome,
        usdc_looted_stroops: Number(entry.usdcLootedStroops),
        attacker_losses: entry.attackerLosses,
        defender_losses: entry.defenderLosses,
        network_mode: networkMode,
        tx_hash: txHash ?? null,
      }),
    });
    if (!res.ok) return { ok: false, mode: "local" };
    const data = (await res.json()) as { configured?: boolean; mode?: string };
    return { ok: true, mode: data.configured && data.mode === "live" ? "live" : "local" };
  } catch {
    return { ok: false, mode: "local" };
  }
}

export async function fetchRemoteAttacks(
  wallClockOffset: number,
  fetchImpl?: FetchLike
): Promise<{ mode: SyncStatus; attacks: AttackHistoryEntry[] }> {
  const fn = fetchImpl ?? defaultFetch();
  if (!fn) return { mode: "local", attacks: [] };
  try {
    const res = await fn("/api/attacks", { method: "GET", headers: { Accept: "application/json" } });
    if (!res.ok) return { mode: "local", attacks: [] };
    const data = (await res.json()) as { configured?: boolean; mode?: string; attacks?: unknown };
    const mode: SyncStatus = data.configured && data.mode === "live" ? "live" : "local";
    const attacks = Array.isArray(data.attacks)
      ? data.attacks
          .map((row) => parseRemoteAttack(row, wallClockOffset))
          .filter((a): a is AttackHistoryEntry => a !== null)
      : [];
    return { mode, attacks };
  } catch {
    return { mode: "local", attacks: [] };
  }
}

/**
 * Merges local and remote attack history deduplicated by `id`, newest-first, capped at `cap`.
 */
export function mergeAttackHistory(
  local: AttackHistoryEntry[],
  remote: AttackHistoryEntry[],
  cap: number = MAX_REMOTE_ATTACKS
): AttackHistoryEntry[] {
  const byId = new Map<string, AttackHistoryEntry>();
  for (const item of local) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  for (const item of remote) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return Array.from(byId.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, cap);
}

/**
 * Merges remote cross-device presence rows into the local Fog-of-War-safe PresenceView.
 * Never exposes USDC balances, defense power, or Bot Thief flags.
 */
export function mergeRemotePresenceIntoView(
  localView: PresenceView,
  remotePlayers: RemotePresencePlayer[],
  nowMs: number,
  viewerId: string
): PresenceView {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const byId = new Map<string, PresenceEntry>();
  for (const entry of localView.entries) {
    const last = entry.isSelf ? safeNow : currentPresenceTime(entry.lastActiveMs, safeNow);
    if (last === null) continue;
    const previous = byId.get(entry.id);
    if (previous && previous.lastActiveMs >= last) continue;
    const age = Math.max(0, safeNow - last);
    const status = statusFromAge(age);
    byId.set(entry.id, {
      id: entry.id,
      name: entry.name,
      rankTier: entry.rankTier,
      isSelf: entry.isSelf,
      status,
      lastActiveMs: last,
      activityLabel: formatRelativeActivity(age, status),
    });
  }

  for (const rp of filterRemotePresence(remotePlayers, safeNow)) {
    const seenMs = Math.min(Date.parse(rp.last_seen_at), safeNow);
    const existing = byId.get(rp.player_id);
    if (existing) {
      if (!existing.isSelf && seenMs > existing.lastActiveMs) {
        const age = Math.max(0, safeNow - seenMs);
        const status = statusFromAge(age);
        existing.lastActiveMs = seenMs;
        existing.status = status;
        existing.activityLabel = formatRelativeActivity(age, status);
      }
      continue;
    }

    const isSelf = rp.player_id === viewerId;
    const effectiveSeen = isSelf ? safeNow : seenMs;
    const age = Math.max(0, safeNow - effectiveSeen);
    const status = statusFromAge(age);
    byId.set(rp.player_id, {
      id: rp.player_id,
      name: rp.enterprise_name,
      rankTier: rp.rank_tier,
      isSelf,
      status,
      lastActiveMs: effectiveSeen,
      activityLabel: formatRelativeActivity(age, status),
    });
  }

  const order: Record<PresenceStatus, number> = { online: 0, idle: 1, offline: 2 };
  const entries = Array.from(byId.values()).sort(
    (a, b) => order[a.status] - order[b.status] || b.lastActiveMs - a.lastActiveMs || a.name.localeCompare(b.name)
  );
  return {
    entries,
    onlineCount: entries.filter((e) => e.status === "online").length,
    idleCount: entries.filter((e) => e.status === "idle").length,
  };
}
