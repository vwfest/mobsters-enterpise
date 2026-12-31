import { checkSolvency, computePowerRating, createInitialWorld, type GameWorld } from "./gameEngine";
import { DEFAULT_BOUNTY_USDC_COST } from "./constants";
import { contractKey } from "./saveVersion";
import {
  applySeedRecords,
  createSeedAttackHistory,
  normalizeAttackHistory,
} from "./attackHistory";

export const STORAGE_KEY = contractKey("mobsters_enterpise_world_v1");
export const TERMS_ACK_KEY = "mobsters_enterpise_terms_v1";
export const NEXT_MOVE_DISMISSED_KEY = contractKey("mobsters_enterpise_next_move_dismissed_v1");

export interface TermsAckRecord {
  version: 1;
  acceptedAt: number;
}

function serializeBigInt(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? `__bi:${value.toString()}` : value;
}

function deserializeBigInt(_key: string, value: unknown): unknown {
  if (typeof value === "string" && value.startsWith("__bi:")) {
    const raw = value.slice(5);
    if (/^-?\d+$/.test(raw)) {
      return BigInt(raw);
    }
  }
  return value;
}

/**
 * Migrates saves created before daily bounty perks: missing cooldown/boost timestamps
 * default to 0, and the stored bounty fee is brought to the current contract default
 * (0.50 USDC). Touches no cash, pool, or balance fields, so solvency is unchanged.
 */
export function migrateBountyFields(world: GameWorld): GameWorld {
  world.bountyUsdcCost = DEFAULT_BOUNTY_USDC_COST;
  for (const ent of Object.values(world.enterprises ?? {})) {
    if (!ent) continue;
    for (const key of ["lastBountyClaimTs", "lastDefenseClaimTs", "attackBoostUntil", "defenseBoostUntil"] as const) {
      const v = ent[key];
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) ent[key] = 0;
    }
  }
  return world;
}

export function isValidWorld(candidate: unknown): candidate is GameWorld {
  if (!candidate || typeof candidate !== "object") return false;
  const w = candidate as Partial<GameWorld>;
  if (w.schemaVersion !== 1) return false;
  if (typeof w.roundId !== "number" || typeof w.now !== "number") return false;
  if (typeof w.contractUsdcBalance !== "bigint" || typeof w.bountyPool !== "bigint") return false;
  if (typeof w.botThiefRebuildBudget !== "bigint") return false;
  if (!w.enterprises || typeof w.enterprises !== "object") return false;
  if (!Array.isArray(w.enterpriseOrder) || w.enterpriseOrder.length === 0) return false;
  if (typeof w.activeProfileId !== "string" || !w.enterprises[w.activeProfileId]?.isPlayable) {
    return false;
  }
  const solvency = checkSolvency(w as GameWorld);
  return solvency.exactMatch && solvency.isSolvent;
}

export function saveWorld(world: GameWorld, storage: Pick<Storage, "setItem"> = window.localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(world, serializeBigInt));
  } catch {
    // Ignore quota/private-browsing errors cleanly.
  }
}

export function loadWorld(storage?: Pick<Storage, "getItem">): GameWorld {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    const raw = store?.getItem(STORAGE_KEY);
    if (!raw) return createInitialWorld();
    const parsed: unknown = JSON.parse(raw, deserializeBigInt);
    if (isValidWorld(parsed)) {
      migrateBountyFields(parsed);
      for (const ent of Object.values(parsed.enterprises)) {
        if (typeof ent.peakPower !== "number" || !Number.isFinite(ent.peakPower)) {
          ent.peakPower = computePowerRating(ent);
        }
      }
      if (!Array.isArray(parsed.attackHistory)) {
        // Pre-history save: seed the demo battle log only if nobody has a recorded
        // W/L yet, so existing records are never contradicted or overwritten.
        const untouched = Object.values(parsed.enterprises).every(
          (ent) => (ent.wins ?? 0) === 0 && (ent.losses ?? 0) === 0
        );
        if (untouched) {
          const seed = createSeedAttackHistory(parsed);
          applySeedRecords(parsed, seed);
          parsed.attackHistory = seed;
        } else {
          parsed.attackHistory = [];
        }
      } else {
        parsed.attackHistory = normalizeAttackHistory(parsed.attackHistory);
      }
      return parsed;
    }
  } catch {
    // Corrupted JSON or invalid schema falls back safely to a fresh world.
  }
  return createInitialWorld();
}

export function hasAcceptedTerms(storage?: Pick<Storage, "getItem">): boolean {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    const raw = store?.getItem(TERMS_ACK_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<TermsAckRecord>;
    return parsed?.version === 1 && typeof parsed.acceptedAt === "number" && Number.isFinite(parsed.acceptedAt);
  } catch {
    return false;
  }
}

export function acceptTerms(
  storage?: Pick<Storage, "setItem">,
  nowMs: number = Date.now()
): TermsAckRecord {
  const record: TermsAckRecord = { version: 1, acceptedAt: nowMs };
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    store?.setItem(TERMS_ACK_KEY, JSON.stringify(record));
  } catch {
    // Ignore quota/private-browsing errors cleanly.
  }
  return record;
}

export function isNextMoveDismissed(storage?: Pick<Storage, "getItem">): boolean {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    return store?.getItem(NEXT_MOVE_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setNextMoveDismissed(
  dismissed: boolean,
  storage?: Pick<Storage, "setItem" | "removeItem">
): void {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    if (!store) return;
    if (dismissed) {
      store.setItem(NEXT_MOVE_DISMISSED_KEY, "1");
    } else {
      store.removeItem(NEXT_MOVE_DISMISSED_KEY);
    }
  } catch {
    // Ignore quota/private-browsing errors cleanly.
  }
}
