import type { AttackMethod, RankTier } from "./constants";
import {
  computeRankTier,
  type Enterprise,
  type GameWorld,
  type UnitForce,
} from "./gameEngine";

/** Public battle-log method ids (as specified for the Past Attacks feature). */
export type HistoryMethod = "hack" | "invade" | "driveby";
export type HistoryOutcome = "attacker_won" | "defender_held";
export type AttackFilter = "all" | "mine" | "wins" | "losses";

export const ATTACK_HISTORY_CAP = 100;

/**
 * One recorded raid. Contains ONLY public information: names, public rank tiers,
 * method, outcome, USDC looted in the raid, and casualties. Never stores defender
 * vault balances, defense power, or any Bot Thief marker.
 */
export interface AttackHistoryEntry {
  id: string;
  /** Game-clock timestamp in seconds. */
  timestamp: number;
  attackerId: string;
  attackerName: string;
  attackerTier: RankTier;
  defenderId: string;
  defenderName: string;
  defenderTier: RankTier;
  method: HistoryMethod;
  outcome: HistoryOutcome;
  usdcLootedStroops: bigint;
  attackerLosses: UnitForce;
  defenderLosses: UnitForce;
  /** Live rows hide tier badges when the tier is unavailable. */
  attackerTierUnknown?: boolean;
  defenderTierUnknown?: boolean;
  /** Live rows show unavailable losses instead of claiming no units were lost. */
  attackerLossesUnknown?: boolean;
  defenderLossesUnknown?: boolean;
  /** Optional v2 Strategy Score delta for the attacker (in stroop-equivalent points). */
  attackerPointsDelta?: bigint;
  /** Optional v2 Strategy Score delta for the defender (in stroop-equivalent points). */
  defenderPointsDelta?: bigint;
  /** Optional v2 12-hour Revenge expiry timestamp granted to defender. */
  revengeGrantedUntil?: number;
  /** Optional flag indicating this attack consumed a Revenge right. */
  revengeUsed?: boolean;
}

export const HISTORY_METHOD_LABELS: Record<HistoryMethod, string> = {
  hack: "Hack",
  invade: "Invade HQ",
  driveby: "Drive-by",
};

export function toHistoryMethod(method: AttackMethod): HistoryMethod {
  if (method === "hack") return "hack";
  if (method === "invade_hq") return "invade";
  return "driveby";
}

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}

function safeForce(value: unknown): UnitForce {
  const f = (value && typeof value === "object" ? value : {}) as Partial<UnitForce>;
  return {
    hitmen: safeCount(f.hitmen),
    thugs: safeCount(f.thugs),
    bodyguards: safeCount(f.bodyguards),
  };
}

function safeTier(value: unknown): RankTier {
  return value === 2 || value === 3 || value === 4 || value === 5 ? value : 1;
}

function safeText(value: unknown, max = 64): string {
  if (typeof value !== "string") return "";
  return value.replace(/[<>\u0000-\u001F\u007F]/g, "").slice(0, max);
}

function safeStroops(value: unknown): bigint | null {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (typeof value === "string" && /^\d{1,40}$/.test(value)) return BigInt(value);
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  return null;
}

/** Validates and normalizes one stored entry; returns null for corrupt entries. */
export function normalizeHistoryEntry(raw: unknown): AttackHistoryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  const attackerId = safeText(e.attackerId);
  const defenderId = safeText(e.defenderId);
  if (!attackerId || !defenderId) return null;
  if (typeof e.timestamp !== "number" || !Number.isFinite(e.timestamp)) return null;
  const method = e.method;
  if (method !== "hack" && method !== "invade" && method !== "driveby") return null;
  const outcome = e.outcome;
  if (outcome !== "attacker_won" && outcome !== "defender_held") return null;
  const loot = safeStroops(e.usdcLootedStroops);
  if (loot === null) return null;
  return {
    id: safeText(e.id, 96) || `atk-${Math.floor(e.timestamp)}-${attackerId}-${defenderId}`,
    timestamp: Math.floor(e.timestamp),
    attackerId,
    attackerName: safeText(e.attackerName, 32) || "Unknown Syndicate",
    attackerTier: safeTier(e.attackerTier),
    defenderId,
    defenderName: safeText(e.defenderName, 32) || "Unknown Syndicate",
    defenderTier: safeTier(e.defenderTier),
    method,
    outcome,
    usdcLootedStroops: loot,
    attackerLosses: safeForce(e.attackerLosses),
    defenderLosses: safeForce(e.defenderLosses),
  };
}

/** Normalizes a stored history array: drops corrupt rows, sorts newest-first, caps at 100. */
export function normalizeAttackHistory(raw: unknown): AttackHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: AttackHistoryEntry[] = [];
  for (const item of raw) {
    const entry = normalizeHistoryEntry(item);
    if (entry) out.push(entry);
  }
  return out
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.timestamp - a.entry.timestamp || a.index - b.index)
    .map((x) => x.entry)
    .slice(0, ATTACK_HISTORY_CAP);
}

/** Prepends a new raid (newest-first) and enforces the 100-entry cap. */
export function appendAttackHistory(
  history: AttackHistoryEntry[] | undefined,
  entry: AttackHistoryEntry
): AttackHistoryEntry[] {
  const base = Array.isArray(history) ? history : [];
  return [entry, ...base].slice(0, ATTACK_HISTORY_CAP);
}

export function buildAttackHistoryEntry(input: {
  world: Pick<GameWorld, "now">;
  attacker: Enterprise;
  defender: Enterprise;
  method: AttackMethod;
  attackerWon: boolean;
  usdcLootedStroops: bigint;
  attackerLosses: UnitForce;
  defenderLosses: UnitForce;
  sequence: number;
  attackerPointsDelta?: bigint;
  defenderPointsDelta?: bigint;
  revengeGrantedUntil?: number;
  revengeUsed?: boolean;
}): AttackHistoryEntry {
  const { world, attacker, defender } = input;
  return {
    id: `atk-${world.now}-${input.sequence}-${attacker.id}-${defender.id}`,
    timestamp: world.now,
    attackerId: attacker.id,
    attackerName: attacker.name,
    attackerTier: computeRankTier(attacker),
    defenderId: defender.id,
    defenderName: defender.name,
    defenderTier: computeRankTier(defender),
    method: toHistoryMethod(input.method),
    outcome: input.attackerWon ? "attacker_won" : "defender_held",
    usdcLootedStroops: input.usdcLootedStroops < 0n ? 0n : input.usdcLootedStroops,
    attackerLosses: { ...input.attackerLosses },
    defenderLosses: { ...input.defenderLosses },
    ...(input.attackerPointsDelta !== undefined ? { attackerPointsDelta: input.attackerPointsDelta } : {}),
    ...(input.defenderPointsDelta !== undefined ? { defenderPointsDelta: input.defenderPointsDelta } : {}),
    ...(input.revengeGrantedUntil ? { revengeGrantedUntil: input.revengeGrantedUntil } : {}),
    ...(input.revengeUsed ? { revengeUsed: true } : {}),
  };
}

/** Result of one battle from the viewer's perspective. */
export function viewerResult(
  entry: AttackHistoryEntry,
  viewerId: string
): "won" | "lost" | "other" {
  if (entry.attackerId === viewerId) {
    return entry.outcome === "attacker_won" ? "won" : "lost";
  }
  if (entry.defenderId === viewerId) {
    return entry.outcome === "defender_held" ? "won" : "lost";
  }
  return "other";
}

export function filterAttackHistory(
  history: AttackHistoryEntry[] | undefined,
  filter: AttackFilter,
  viewerId: string
): AttackHistoryEntry[] {
  const list = Array.isArray(history) ? history : [];
  if (filter === "mine") {
    return list.filter((e) => e.attackerId === viewerId || e.defenderId === viewerId);
  }
  if (filter === "wins") return list.filter((e) => viewerResult(e, viewerId) === "won");
  if (filter === "losses") return list.filter((e) => viewerResult(e, viewerId) === "lost");
  return [...list];
}

interface SeedSpec {
  minutesAgo: number;
  attackerId: string;
  defenderId: string;
  method: HistoryMethod;
  outcome: HistoryOutcome;
  lootUsdc: bigint;
  attackerLosses: UnitForce;
  defenderLosses: UnitForce;
}

/**
 * Demo battle log shown on first load. Every syndicate (including the disguised
 * rival) appears on both sides so the log never hints at which one is the Bot Thief.
 * W/L totals implied here are applied to the demo enterprises by applySeedRecords.
 */
const DEMO_SEED: SeedSpec[] = [
  { minutesAgo: 38, attackerId: "ent_harbor_syndicate", defenderId: "ent_crimson_cartel", method: "driveby", outcome: "defender_held", lootUsdc: 0n, attackerLosses: { hitmen: 0, thugs: 1, bodyguards: 0 }, defenderLosses: { hitmen: 0, thugs: 0, bodyguards: 0 } },
  { minutesAgo: 74, attackerId: "ent_crimson_cartel", defenderId: "ent_velvet_syndicate", method: "hack", outcome: "attacker_won", lootUsdc: 3n, attackerLosses: { hitmen: 0, thugs: 0, bodyguards: 1 }, defenderLosses: { hitmen: 0, thugs: 1, bodyguards: 0 } },
  { minutesAgo: 126, attackerId: "ent_velvet_syndicate", defenderId: "ent_harbor_syndicate", method: "invade", outcome: "attacker_won", lootUsdc: 11n, attackerLosses: { hitmen: 1, thugs: 2, bodyguards: 0 }, defenderLosses: { hitmen: 0, thugs: 1, bodyguards: 1 } },
  { minutesAgo: 190, attackerId: "ent_crimson_cartel", defenderId: "ent_harbor_syndicate", method: "invade", outcome: "attacker_won", lootUsdc: 14n, attackerLosses: { hitmen: 2, thugs: 1, bodyguards: 0 }, defenderLosses: { hitmen: 0, thugs: 1, bodyguards: 2 } },
  { minutesAgo: 255, attackerId: "ent_harbor_syndicate", defenderId: "ent_velvet_syndicate", method: "hack", outcome: "defender_held", lootUsdc: 0n, attackerLosses: { hitmen: 0, thugs: 0, bodyguards: 2 }, defenderLosses: { hitmen: 0, thugs: 0, bodyguards: 1 } },
  { minutesAgo: 331, attackerId: "ent_velvet_syndicate", defenderId: "ent_crimson_cartel", method: "driveby", outcome: "defender_held", lootUsdc: 0n, attackerLosses: { hitmen: 0, thugs: 1, bodyguards: 0 }, defenderLosses: { hitmen: 0, thugs: 0, bodyguards: 0 } },
];

const ONE = 10_000_000n;

/** Builds the seeded demo battle log (newest-first) for enterprises that still exist. */
export function createSeedAttackHistory(world: GameWorld): AttackHistoryEntry[] {
  const out: AttackHistoryEntry[] = [];
  DEMO_SEED.forEach((s, i) => {
    const attacker = world.enterprises[s.attackerId];
    const defender = world.enterprises[s.defenderId];
    if (!attacker || !defender) return;
    out.push({
      id: `seed-${i + 1}-${s.attackerId}-${s.defenderId}`,
      timestamp: world.roundStart - s.minutesAgo * 60,
      attackerId: attacker.id,
      attackerName: attacker.name,
      attackerTier: computeRankTier(attacker),
      defenderId: defender.id,
      defenderName: defender.name,
      defenderTier: computeRankTier(defender),
      method: s.method,
      outcome: s.outcome,
      usdcLootedStroops: s.lootUsdc * ONE,
      attackerLosses: { ...s.attackerLosses },
      defenderLosses: { ...s.defenderLosses },
    });
  });
  return out;
}

/** Sets demo W/L records so they exactly match the seeded battle log. */
export function applySeedRecords(world: GameWorld, history: AttackHistoryEntry[]): void {
  for (const ent of Object.values(world.enterprises)) {
    ent.wins = 0;
    ent.losses = 0;
  }
  for (const e of history) {
    const attacker = world.enterprises[e.attackerId];
    const defender = world.enterprises[e.defenderId];
    if (!attacker || !defender) continue;
    if (e.outcome === "attacker_won") {
      attacker.wins += 1;
      defender.losses += 1;
    } else {
      attacker.losses += 1;
      defender.wins += 1;
    }
  }
}
