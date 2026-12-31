import type { RankTier } from "./constants";
import { computeRankTier, type GameWorld } from "./gameEngine";
import { contractKey } from "./saveVersion";

export type PresenceStatus = "online" | "idle" | "offline";

export const PRESENCE_KEY = contractKey("mobsters_enterpise_presence_v1");
export const PRESENCE_CHANNEL = contractKey("mobsters_enterpise_presence_channel_v1");
export const PRESENCE_HEARTBEAT_MS = 15_000;
export const ONLINE_WINDOW_MS = 2 * 60_000;
export const IDLE_WINDOW_MS = 10 * 60_000;
/** Small tolerance for clock skew between tabs before a timestamp counts as "future". */
const FUTURE_SKEW_MS = 60_000;

/** enterpriseId -> last real activity (wall-clock ms). */
export type PresenceBeats = Record<string, number>;

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

function defaultStorage(): Storage | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

function isValidId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 80 && !id.startsWith("__");
}

/** Parses stored beats, dropping anything corrupt, non-finite, or absurd. */
export function parsePresence(raw: unknown): PresenceBeats {
  const out: PresenceBeats = {};
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return out;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
  const beats = (parsed as { beats?: unknown }).beats;
  if (!beats || typeof beats !== "object" || Array.isArray(beats)) return out;
  for (const [id, value] of Object.entries(beats as Record<string, unknown>)) {
    if (!isValidId(id)) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    out[id] = value;
  }
  return out;
}

export function loadPresence(storage?: ReadableStorage): PresenceBeats {
  try {
    const store = storage ?? defaultStorage();
    const raw = store?.getItem(PRESENCE_KEY);
    if (!raw) return {};
    return parsePresence(raw);
  } catch {
    return {};
  }
}

export function savePresence(beats: PresenceBeats, storage?: WritableStorage): void {
  try {
    const store = storage ?? defaultStorage();
    store?.setItem(PRESENCE_KEY, JSON.stringify({ version: 1, beats }));
  } catch {
    // Ignore quota/private-browsing errors cleanly.
  }
}

/** Merges two beat maps keeping the most recent valid timestamp per enterprise. */
export function mergePresence(a: PresenceBeats, b: PresenceBeats): PresenceBeats {
  const out: PresenceBeats = { ...a };
  for (const [id, ts] of Object.entries(b)) {
    if (!isValidId(id) || typeof ts !== "number" || !Number.isFinite(ts)) continue;
    if (!(id in out) || ts > out[id]) out[id] = ts;
  }
  return out;
}

/**
 * Records a heartbeat for the active playable profile. Reads the latest stored
 * beats first so concurrent tabs never clobber each other's heartbeats.
 */
export function recordHeartbeat(
  profileId: string,
  nowMs: number = Date.now(),
  storage?: ReadableStorage & WritableStorage
): PresenceBeats {
  const store = storage ?? defaultStorage();
  const beats = loadPresence(store);
  if (isValidId(profileId) && Number.isFinite(nowMs) && nowMs > 0) {
    beats[profileId] = nowMs;
  }
  if (store) savePresence(beats, store);
  return beats;
}

/** Removes beats for enterprises that no longer exist (e.g. deleted profiles). */
export function prunePresence(beats: PresenceBeats, world: GameWorld): PresenceBeats {
  const out: PresenceBeats = {};
  for (const [id, ts] of Object.entries(beats)) {
    if (world.enterprises[id]) out[id] = ts;
  }
  return out;
}

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Natural simulated presence for syndicates nobody is actively commanding in a tab
 * (demo rivals and the disguised rival). Derived only from the public id and the
 * clock, identically for every enterprise, so it never distinguishes the Bot Thief.
 */
export function simulatedLastActive(id: string, nowMs: number): number {
  const cycle = 12 * 60_000;
  const h = hashId(id);
  const phase = (nowMs + (h % cycle)) % cycle;
  let age: number;
  if (phase < 6 * 60_000) {
    age = 5_000 + (phase % 50_000); // online
  } else if (phase < 10 * 60_000) {
    age = ONLINE_WINDOW_MS + 30_000 + (phase % 6 * 60_000); // idle
  } else {
    age = IDLE_WINDOW_MS + 60_000 + (phase % 20 * 60_000); // offline
  }
  return nowMs - age;
}

export function statusFromAge(ageMs: number): PresenceStatus {
  if (ageMs < ONLINE_WINDOW_MS) return "online";
  if (ageMs < IDLE_WINDOW_MS) return "idle";
  return "offline";
}

export function formatRelativeActivity(ageMs: number, status: PresenceStatus): string {
  if (status === "online" && ageMs < 60_000) return "Active now";
  const mins = Math.floor(ageMs / 60_000);
  if (mins < 1) return "Active now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Public, fog-of-war safe presence row. */
export interface PresenceEntry {
  id: string;
  name: string;
  rankTier: RankTier;
  isSelf: boolean;
  status: PresenceStatus;
  lastActiveMs: number;
  activityLabel: string;
}

export interface PresenceView {
  entries: PresenceEntry[];
  onlineCount: number;
  idleCount: number;
}

/**
 * Builds the Who's Online list. Exposes only public info (name, public rank tier,
 * status). Never includes USDC balances, defense power, or Bot Thief identity.
 */
export function buildPresenceView(
  world: GameWorld,
  beats: PresenceBeats,
  nowMs: number,
  viewerId: string = world.activeProfileId
): PresenceView {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const entries: PresenceEntry[] = [];
  for (const id of world.enterpriseOrder) {
    const ent = world.enterprises[id];
    if (!ent || ent.settled) continue;
    const isSelf = id === viewerId;
    let last: number | undefined = beats[id];
    if (typeof last !== "number" || !Number.isFinite(last) || last <= 0) last = undefined;
    // Future timestamps (clock skew or tampering) are clamped to now.
    if (last !== undefined && last > safeNow + FUTURE_SKEW_MS) last = safeNow;
    if (last !== undefined && last > safeNow) last = safeNow;

    let lastActiveMs: number;
    if (isSelf) {
      lastActiveMs = safeNow; // the player viewing right now is active
    } else if (last !== undefined && safeNow - last < IDLE_WINDOW_MS) {
      lastActiveMs = last; // real heartbeat from another tab / recent profile switch
    } else {
      const simulated = simulatedLastActive(id, safeNow);
      lastActiveMs = last !== undefined ? Math.max(last, simulated) : simulated;
    }
    const age = Math.max(0, safeNow - lastActiveMs);
    const status = statusFromAge(age);
    entries.push({
      id,
      name: ent.name,
      rankTier: computeRankTier(ent),
      isSelf,
      status,
      lastActiveMs,
      activityLabel: formatRelativeActivity(age, status),
    });
  }
  const order: Record<PresenceStatus, number> = { online: 0, idle: 1, offline: 2 };
  entries.sort(
    (a, b) => order[a.status] - order[b.status] || b.lastActiveMs - a.lastActiveMs || a.name.localeCompare(b.name)
  );
  return {
    entries,
    onlineCount: entries.filter((e) => e.status === "online").length,
    idleCount: entries.filter((e) => e.status === "idle").length,
  };
}

export const PRESENCE_STATUS_LABELS: Record<PresenceStatus, string> = {
  online: "Online",
  idle: "Idle",
  offline: "Offline",
};
