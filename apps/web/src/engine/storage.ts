import { checkSolvency, createInitialWorld, type GameWorld } from "./gameEngine";

export const STORAGE_KEY = "mobsters_enterpise_world_v1";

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
      return parsed;
    }
  } catch {
    // Corrupted JSON or invalid schema falls back safely to a fresh world.
  }
  return createInitialWorld();
}
