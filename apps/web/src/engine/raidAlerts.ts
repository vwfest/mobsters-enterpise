import { HISTORY_METHOD_LABELS, normalizeHistoryEntry, type AttackHistoryEntry } from "./attackHistory";
import type { LiveFeedEntry } from "./liveFeed";
import type { GameWorld } from "./gameEngine";
import { isJudgesPath } from "./judgesDemo";
import { CONTRACT_NS } from "./saveVersion";

export type AlertMode = "play" | "judges";
export type AlertStorage = Pick<Storage, "getItem" | "setItem">;

export interface RaidAlert {
  key: string;
  timestamp: number;
  attackerName: string;
  method: string;
  won: boolean;
  lost: bigint;
}

const PREFIX = "mobsters_enterpise_raid_alerts_v1_";
const LIMIT = 200;
const fallback = new Map<string, string>();

export function alertStorageKey(mode: AlertMode, profileId: string): string {
  const scope = mode === "play" ? mode + "_" + CONTRACT_NS : mode;
  return PREFIX + scope + ":" + encodeURIComponent(profileId);
}

function sharedId(id: string): string {
  const cleaned = id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  return cleaned.length >= 3 ? cleaned : ("me_" + cleaned).padEnd(3, "0");
}

function displayName(name: string): string {
  const clean = name.replace(/<[^>]*>/g, "").replace(/[<>\u0000-\u001F\u007F]/g, "").trim();
  return clean.replace(/\b[GC][A-Z2-7]{55}\b/g, "Unknown Syndicate") || "Unknown Syndicate";
}

export function collectRaidAlerts(input: {
  mode: AlertMode;
  world: Pick<GameWorld, "activeProfileId" | "attackHistory">;
  remote?: AttackHistoryEntry[];
  live?: boolean;
  liveId?: string;
}): RaidAlert[] {
  const me = input.world.activeProfileId;
  const isolated = input.mode === "judges" || isJudgesPath();
  const result = new Map<string, RaidAlert>();
  const add = (raw: AttackHistoryEntry, ids: string[]) => {
    const e = normalizeHistoryEntry(raw);
    if (!e || !ids.includes(e.defenderId) || ids.includes(e.attackerId)) return;
    const key = sharedId(e.id);
    if (result.has(key)) return;
    const won = e.outcome === "defender_held";
    result.set(key, {
      key,
      timestamp: e.timestamp,
      attackerName: displayName(typeof raw.attackerName === "string" ? raw.attackerName : e.attackerName).slice(0, 48),
      method: HISTORY_METHOD_LABELS[e.method],
      won,
      lost: won ? 0n : e.usdcLootedStroops,
    });
  };
  for (const e of (input.world.attackHistory ?? []).slice(0, 100)) add(e, [me]);
  if (!isolated && input.live) {
    const ids = [me, sharedId(me)];
    if (input.liveId) ids.push(input.liveId);
    for (const e of (input.remote ?? []).slice(0, 100)) add(e, ids);
  }
  return [...result.values()].sort((a, b) => b.timestamp - a.timestamp).slice(0, LIMIT);
}

/**
 * Live play (Google custodial or Freighter on the v2 contract): alerts come ONLY from the
 * on-chain feed, and only from attacks the server tagged as incoming against the viewer's
 * own enterprise. Local simulation history, NPC seeds, remote Live Sync rows, and other
 * players' on-chain attacks are never alerts here.
 */
export function collectLiveRaidAlerts(feed: readonly LiveFeedEntry[] | undefined): RaidAlert[] {
  const result = new Map<string, RaidAlert>();
  for (const e of (Array.isArray(feed) ? (feed as readonly LiveFeedEntry[]) : []).slice(0, 100)) {
    if (!e || e.incoming !== true || e.outgoing === true) continue;
    const key = sharedId(e.id);
    if (result.has(key)) continue;
    const won = e.outcome === "defender_held";
    result.set(key, {
      key,
      timestamp: e.timestamp,
      attackerName: displayName(e.attackerName).slice(0, 48),
      method: HISTORY_METHOD_LABELS[e.method] ?? "Raid",
      won,
      lost: won ? 0n : e.usdcLootedStroops,
    });
  }
  return [...result.values()].sort((a, b) => b.timestamp - a.timestamp).slice(0, LIMIT);
}

/** Live Past Attacks: only real on-chain attacks that involve the viewer's own enterprise. */
export function liveHistoryForPlayer<T extends LiveFeedEntry>(feed: readonly T[] | undefined): T[] {
  return (Array.isArray(feed) ? (feed as readonly T[]) : []).filter((e) => e && (e.incoming === true || e.outgoing === true));
}

function browserStore(): AlertStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadReadAlerts(mode: AlertMode, profileId: string, store?: AlertStorage | null): string[] {
  const key = alertStorageKey(mode, profileId);
  try {
    let raw: string | null;
    if (store !== undefined) raw = store?.getItem(key) ?? null;
    else if (fallback.has(key)) raw = fallback.get(key)!;
    else raw = browserStore()?.getItem(key) ?? null;
    if (!raw || raw.length > 100_000) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    const p = parsed as Record<string, unknown>;
    if (p.version !== 1 || !Array.isArray(p.read) || p.read.length > LIMIT) return [];
    if (!p.read.every((id) => typeof id === "string" && id.length > 0 && id.length <= 96)) return [];
    return [...new Set(p.read as string[])];
  } catch {
    return [];
  }
}

export function markAllAlertsRead(
  mode: AlertMode, profileId: string, alerts: RaidAlert[], store?: AlertStorage | null
): string[] {
  const read = [...new Set(alerts.map((a) => a.key))].slice(0, LIMIT);
  const key = alertStorageKey(mode, profileId);
  const value = JSON.stringify({ version: 1, read });
  try {
    const target = store !== undefined ? store : browserStore();
    if (!target) throw new Error("Storage unavailable");
    target.setItem(key, value);
    if (store === undefined) fallback.delete(key);
  } catch {
    if (store === undefined) fallback.set(key, value);
  }
  return read;
}

export function clearJudgesAlerts(): void {
  const prefix = PREFIX + "judges:";
  for (const key of [...fallback.keys()]) {
    if (key.startsWith(prefix)) fallback.delete(key);
  }
  try {
    const s = window.localStorage;
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const key = s.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) s.removeItem(key);
  } catch {
    // The demo can still reset without persistent storage.
  }
}

export function unreadAlerts(alerts: RaidAlert[], read: string[]): RaidAlert[] {
  const seen = new Set(read);
  return alerts.filter((a) => !seen.has(a.key));
}

export function alertTimeAgo(now: number, timestamp: number): string {
  const age = Math.max(0, Math.floor(now - timestamp));
  if (!Number.isFinite(age) || age < 60) return "Just now";
  if (age < 3600) return Math.floor(age / 60) + "m ago";
  if (age < 86400) return Math.floor(age / 3600) + "h ago";
  return Math.floor(age / 86400) + "d ago";
}
