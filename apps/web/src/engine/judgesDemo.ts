import { normalizeAttackHistory } from "./attackHistory";
import { BOT_THIEF_DISGUISED_NAME, ONE_USDC } from "./constants";
import {
  computePowerRating, createInitialWorld, createProfile, depositCash, getFogOfWarView,
  hireUnits, switchProfile, syncRealTime, type GameWorld,
} from "./gameEngine";
import { isValidWorld, migrateBountyFields, NEXT_MOVE_DISMISSED_KEY, saveWorld, STORAGE_KEY, TERMS_ACK_KEY } from "./storage";

export const JUDGES_STORAGE_KEY = "mobsters_enterpise_judges_world_v1";
export const JUDGES_CHECKLIST_KEY = "mobsters_enterpise_judges_checklist_v1";
export const JUDGES_TERMS_KEY = "mobsters_enterpise_judges_terms_v1";
export const JUDGES_NEXT_MOVE_KEY = "mobsters_enterpise_judges_next_move_v1";

export const JUDGES_STEPS = ["hire", "scout", "raid", "thief", "history", "rankings"] as const;
export type JudgesStep = typeof JUDGES_STEPS[number];
export type JudgesStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const memory = new Map<string, string>();

function browserStorage(): JudgesStorage {
  return {
    getItem(k) {
      try { return window.localStorage.getItem(k); }
      catch { return memory.get(k) ?? null; }
    },
    setItem(k, v) {
      memory.set(k, v);
      try { window.localStorage.setItem(k, v); } catch { /* Keep this session in memory. */ }
    },
    removeItem(k) {
      memory.delete(k);
      try { window.localStorage.removeItem(k); } catch { /* Ignore unavailable storage. */ }
    },
  };
}

const MAPPING: Record<string, string> = {
  [STORAGE_KEY]: JUDGES_STORAGE_KEY,
  [TERMS_ACK_KEY]: JUDGES_TERMS_KEY,
  [NEXT_MOVE_DISMISSED_KEY]: JUDGES_NEXT_MOVE_KEY,
};

/** Adapts the existing game storage helpers to keys used only by the judges demo. */
export function judgesAdapter(store: JudgesStorage = browserStorage()): JudgesStorage {
  const mapped = (key: string) => {
    const value = Object.prototype.hasOwnProperty.call(MAPPING, key) ? MAPPING[key] : undefined;
    if (!value) throw new Error("Storage key is outside the judges demo.");
    return value;
  };
  return {
    getItem: (key) => store.getItem(mapped(key)),
    setItem: (key, value) => store.setItem(mapped(key), value),
    removeItem: (key) => store.removeItem(mapped(key)),
  };
}

export function createJudgesWorld(nowMs: number = Date.now()): GameWorld {
  let w = createInitialWorld(Math.floor(nowMs / 1000), { seedHistory: false });
  const crimson = "ent_crimson_cartel";
  const harbor = "ent_harbor_syndicate";
  w = depositCash(w, crimson, 400n * ONE_USDC);
  w = depositCash(w, harbor, 400n * ONE_USDC);
  w = createProfile(w, "Copper Row", 200n * ONE_USDC);
  const copper = w.activeProfileId;
  w = hireUnits(w, copper, "thug", 3);
  w.enterprises[crimson].turns = 1500;
  w.enterprises[harbor].turns = 1500;
  w = hireUnits(w, crimson, "thug", 15);
  w = hireUnits(w, harbor, "thug", 12);
  w = hireUnits(w, harbor, "bodyguard", 2);

  for (const id of w.enterpriseOrder) {
    const e = w.enterprises[id];
    e.protectionUntil = w.now;
    e.peakPower = Math.max(e.peakPower, computePowerRating(e));
    if (e.isPlayable) {
      e.turns = 300;
      e.lastTurnTs = w.now;
    }
  }
  w.enterpriseOrder = [crimson, harbor, copper, w.botThiefId];
  w = switchProfile(w, crimson);
  w.logs = [{
    id: "judges-start",
    ts: w.now,
    viewerId: "global",
    kind: "info",
    title: "Hackathon Judges Demo",
    detail: "Pre-funded syndicates are ready. Starting shields have expired so you can raid immediately.",
  }];
  w.attackHistory = [];
  for (const e of Object.values(w.enterprises)) {
    e.wins = 0;
    e.losses = 0;
  }
  return syncRealTime(w, nowMs);
}

function finite(n: unknown): boolean {
  return typeof n === "number" && Number.isFinite(n);
}

function structurallySound(w: GameWorld): boolean {
  try {
    if (!finite(w.now) || !finite(w.roundStart) || !finite(w.roundEnd)) return false;
    if (typeof w.hireUsdcCost !== "bigint" || typeof w.bountyUsdcCost !== "bigint" || typeof w.minScoutFee !== "bigint") return false;
    if (!w.enterprises[w.botThiefId] || !Array.isArray(w.logs) || !Array.isArray(w.attackHistory)) return false;
    if (!w.intelByViewer || typeof w.intelByViewer !== "object") return false;
    if (new Set(w.enterpriseOrder).size !== w.enterpriseOrder.length) return false;
    for (const id of w.enterpriseOrder) {
      const e = w.enterprises[id];
      if (!e || e.id !== id || typeof e.name !== "string") return false;
      if (typeof e.cash !== "bigint" || typeof e.lockedCash !== "bigint" || e.cash < 0n || e.lockedCash < 0n) return false;
      for (const n of [e.turns, e.pendingBonusTurns, e.lastTurnTs, e.protectionUntil, e.hitmen, e.thugs, e.bodyguards, e.wins, e.losses]) {
        if (!finite(n) || n < 0) return false;
      }
    }
    for (const l of w.logs) {
      if (!l || typeof l.title !== "string" || typeof l.detail !== "string") return false;
    }
    getFogOfWarView(w);
    return true;
  } catch {
    return false;
  }
}

export function loadJudgesWorld(store: JudgesStorage = browserStorage(), nowMs: number = Date.now()): GameWorld {
  try {
    const raw = store.getItem(JUDGES_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw, (_key, value: unknown) => {
        if (typeof value === "string" && value.startsWith("__bi:")) {
          const n = value.slice(5);
          if (/^-?\d+$/.test(n)) return BigInt(n);
        }
        return value;
      });
      if (isValidWorld(parsed) && structurallySound(parsed)) {
        parsed.attackHistory = normalizeAttackHistory(parsed.attackHistory);
        return syncRealTime(migrateBountyFields(parsed), nowMs);
      }
    }
  } catch {
    // Fall back to a fresh judges demo below.
  }
  return createJudgesWorld(nowMs);
}

export function saveJudgesWorld(world: GameWorld, store: JudgesStorage = browserStorage()): void {
  saveWorld(world, judgesAdapter(store));
}

export function loadJudgesChecklist(store: JudgesStorage = browserStorage()): JudgesStep[] {
  try {
    const parsed: unknown = JSON.parse(store.getItem(JUDGES_CHECKLIST_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return JUDGES_STEPS.filter((s) => parsed.includes(s));
  } catch {
    return [];
  }
}

export function saveJudgesChecklist(steps: JudgesStep[], store: JudgesStorage = browserStorage()): void {
  try {
    store.setItem(JUDGES_CHECKLIST_KEY, JSON.stringify(steps));
  } catch {
    // Ignore unavailable storage.
  }
}

export function resetJudgesDemo(store: JudgesStorage = browserStorage(), nowMs: number = Date.now()): GameWorld {
  const world = createJudgesWorld(nowMs);
  for (const key of [JUDGES_STORAGE_KEY, JUDGES_CHECKLIST_KEY, JUDGES_TERMS_KEY, JUDGES_NEXT_MOVE_KEY]) {
    try { store.removeItem(key); } catch { /* Ignore unavailable storage. */ }
  }
  saveJudgesWorld(world, store);
  return world;
}

export function isJudgesPath(): boolean {
  try {
    return typeof window !== "undefined" &&
      typeof window.location?.pathname === "string" &&
      (window.location.pathname.replace(/\/+$/, "").toLowerCase() === "/judges");
  } catch {
    return false;
  }
}

export const JUDGES_THIEF_HINT = BOT_THIEF_DISGUISED_NAME;
