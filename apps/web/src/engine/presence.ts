import type { RankTier } from "./constants";
import { computeRankTier, type GameWorld } from "./gameEngine";
import { contractKey } from "./saveVersion";
import { TESTNET_MANIFEST } from "./testnet";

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

/** Parses stored beats, dropping anything corrupt, non-finite, or from another contract. */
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
  const envelope = parsed as Record<string, unknown>;
  if (envelope.version !== undefined && envelope.version !== 1 && envelope.version !== 2) return out;
  if (envelope.contract_id !== undefined && envelope.contract_id !== TESTNET_MANIFEST.contractId) return out;
  if (envelope.version === 2 && envelope.contract_id !== TESTNET_MANIFEST.contractId) return out;
  const beats = envelope.beats;
  if (!beats || typeof beats !== "object" || Array.isArray(beats)) return out;
  for (const [id, value] of Object.entries(beats as Record<string, unknown>)) {
    if (!isValidId(id)) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    out[id] = value;
  }
  return out;
}

/** Returns a usable heartbeat time, or null for missing, expired, corrupt, or far-future data. */
export function currentPresenceTime(ts: unknown, nowMs: number): number | null {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0 || !Number.isFinite(nowMs)) return null;
  if (ts > nowMs + FUTURE_SKEW_MS) return null;
  const effective = Math.min(ts, nowMs);
  return effectiveStatus(nowMs - effective) === "offline" ? null : effective;
}

function effectiveStatus(ageMs: number): PresenceStatus {
  if (ageMs < ONLINE_WINDOW_MS) return "online";
  if (ageMs < IDLE_WINDOW_MS) return "idle";
  return "offline";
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
    store?.setItem(PRESENCE_KEY, JSON.stringify({ version: 2, contract_id: TESTNET_MANIFEST.contractId, beats }));
  } catch {
    // Ignore quota/private-browsing errors cleanly.
  }
}

/** Merges two beat maps keeping the most recent valid timestamp per enterprise. */
export function mergePresence(a: PresenceBeats, b: PresenceBeats): PresenceBeats {
  const out: PresenceBeats = { ...a };
  for (const [id, ts] of Object.entries(b)) {
    if (!isValidId(id) || typeof ts !== "number" || !Number.isFinite(ts)) continue;
    if (!Object.prototype.hasOwnProperty.call(out, id) || ts > out[id]) out[id] = ts;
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
  storage?: ReadableStorage & WritableStorage,
  world?: GameWorld
): PresenceBeats {
  const store = storage ?? defaultStorage();
  let beats = loadPresence(store);
  if (world) beats = pruneCurrentPresence(beats, world, nowMs);
  if (isValidId(profileId) && Number.isFinite(nowMs) && nowMs > 0 && (!world || existingPresenceProfile(world, profileId))) {
    beats[profileId] = nowMs;
  }
  if (store) savePresence(beats, store);
  return beats;
}

function ownEnterprise(world: GameWorld, id: string): GameWorld["enterprises"][string] | undefined {
  if (!Object.prototype.hasOwnProperty.call(world.enterprises, id)) return undefined;
  const ent = world.enterprises[id];
  if (!ent || typeof ent !== "object" || ent.id !== id || ent.settled) return undefined;
  const extra = ent as unknown as Record<string, unknown>;
  if (extra.deleted || extra.deletedAt || extra.deleted_at) return undefined;
  if (extra.contract_id !== undefined && extra.contract_id !== TESTNET_MANIFEST.contractId) return undefined;
  if (extra.contractId !== undefined && extra.contractId !== TESTNET_MANIFEST.contractId) return undefined;
  return ent;
}

function existingPresenceProfile(world: GameWorld, id: string): boolean {
  return world.enterpriseOrder.includes(id) && ownEnterprise(world, id) !== undefined;
}

function currentWorld(world: GameWorld): boolean {
  const extra = world as unknown as Record<string, unknown>;
  if (extra.contract_id !== undefined && extra.contract_id !== TESTNET_MANIFEST.contractId) return false;
  if (extra.contractId !== undefined && extra.contractId !== TESTNET_MANIFEST.contractId) return false;
  return true;
}

/** Removes beats for enterprises that no longer exist (e.g. deleted profiles). */
export function prunePresence(beats: PresenceBeats, world: GameWorld): PresenceBeats {
  const out: PresenceBeats = {};
  if (!currentWorld(world)) return out;
  const ids = new Set(world.enterpriseOrder);
  for (const [id, ts] of Object.entries(beats)) {
    if (isValidId(id) && ids.has(id) && ownEnterprise(world, id)) out[id] = ts;
  }
  return out;
}

/** Removes deleted-profile beats and every heartbeat outside the online/idle window. */
export function pruneCurrentPresence(beats: PresenceBeats, world: GameWorld, nowMs: number): PresenceBeats {
  const out: PresenceBeats = {};
  for (const [id, ts] of Object.entries(prunePresence(beats, world))) {
    if (currentPresenceTime(ts, nowMs) !== null) out[id] = ts;
  }
  return out;
}

/** Persists removal of deleted and expired local heartbeats, including legacy contract keys. */
export function syncStoredPresence(
  world: GameWorld,
  nowMs: number,
  storage?: ReadableStorage & WritableStorage
): PresenceBeats {
  const store = storage ?? defaultStorage();
  try {
    if (!store) return {};
    const enumerable = store as Partial<Pick<Storage, "length" | "key" | "removeItem">>;
    if (typeof enumerable.length === "number" && typeof enumerable.key === "function" && typeof enumerable.removeItem === "function") {
      for (let i = enumerable.length - 1; i >= 0; i--) {
        const key = enumerable.key.call(store as Storage, i);
        if (key && key !== PRESENCE_KEY && !key.includes("judges") &&
            (key === "mobsters_enterpise_presence_v1" || key.startsWith("mobsters_enterpise_presence_v1_"))) {
          enumerable.removeItem.call(store as Storage, key);
        }
      }
    }
    const loaded = loadPresence(store);
    const pruned = pruneCurrentPresence(loaded, world, nowMs);
    const raw = store.getItem(PRESENCE_KEY);
    if (raw) {
      const next = JSON.stringify({ version: 2, contract_id: TESTNET_MANIFEST.contractId, beats: pruned });
      if (raw !== next) savePresence(pruned, store);
    }
    return pruned;
  } catch {
    return {};
  }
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
 * Only real recent heartbeats are used. Every profile is treated by the same rules,
 * so the list does not reveal which syndicate is the disguised Bot Thief.
 */
export function buildPresenceView(
  world: GameWorld,
  beats: PresenceBeats,
  nowMs: number,
  viewerId: string = world.activeProfileId,
  options: { demoSimulation?: boolean } = {}
): PresenceView {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const entries: PresenceEntry[] = [];
  if (!currentWorld(world)) return { entries, onlineCount: 0, idleCount: 0 };
  const seen = new Set<string>();
  for (const id of world.enterpriseOrder) {
    if (seen.has(id)) continue;
    seen.add(id);
    const ent = ownEnterprise(world, id);
    if (!ent || typeof ent.name !== "string" || !ent.name.trim()) continue;
    const isSelf = id === viewerId;
    const last = Object.prototype.hasOwnProperty.call(beats, id) ? beats[id] : undefined;

    let lastActiveMs: number | null;
    if (isSelf) {
      lastActiveMs = safeNow; // the player viewing right now is active
    } else {
      lastActiveMs = currentPresenceTime(last, safeNow);
      // Isolated /judges demo only. Never enabled for normal or live play.
      if (lastActiveMs === null && options.demoSimulation) {
        lastActiveMs = simulatedLastActive(id, safeNow);
      }
    }
    if (lastActiveMs === null) continue;
    const age = Math.max(0, safeNow - lastActiveMs);
    const status = statusFromAge(age);
    entries.push({
      id,
      name: ent.name.replace(/G[A-Z2-7]{55}/g, "Hidden"),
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
  return options.demoSimulation
    ? {
        entries,
        onlineCount: entries.filter((e) => e.status === "online").length,
        idleCount: entries.filter((e) => e.status === "idle").length,
      }
    : dedupePresenceEntries(entries);
}

/** Normalizes a displayed syndicate name for duplicate detection. */
export function presenceNameKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Keeps one entry per player id and per displayed name, preferring the viewer, then the newest activity. */
export function dedupePresenceEntries(input: readonly PresenceEntry[]): PresenceView {
  const priority = (x: PresenceEntry, y: PresenceEntry): number =>
    Number(y.isSelf) - Number(x.isSelf) ||
    y.lastActiveMs - x.lastActiveMs ||
    (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
  const ranked = [...input].sort(priority);
  const ids = new Set<string>();
  const names = new Set<string>();
  const kept = new Set<PresenceEntry>();
  for (const e of ranked) {
    const name = presenceNameKey(e.name);
    if (ids.has(e.id) || names.has(name)) continue;
    ids.add(e.id);
    names.add(name);
    kept.add(e);
  }
  const entries = input.filter((e) => kept.has(e));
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
