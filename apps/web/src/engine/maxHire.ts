import { DEFAULT_HIRE_USDC_COST, MAX_TURNS, TURN_CYCLE_SECS, TURNS_PER_CYCLE, UNIT_SPECS, type UnitType } from "./constants";
import type { FogOfWarView } from "./gameEngine";
import { isJudgesPath } from "./judgesDemo";

/** Matches the custodial API's per-call ceiling. */
export const LIVE_MAX_HIRE_UNITS = 1_000;
const U32_MAX = 4_294_967_295;

export interface ChainHireState {
  turns: number;
  pendingBonusTurns: number;
  lastTurnTs: number;
  ledgerTime: number;
  roundId: number;
  roundEnd: number;
  cash: string;
  lockedCash: string;
  hireUsdcCost: string;
  settled: boolean;
  hitmen: number;
  thugs: number;
  bodyguards: number;
}

export interface HireResources {
  turns: number;
  cash: bigint;
  lockedCash: bigint;
  settled?: boolean;
  hitmen?: number;
  thugs?: number;
  bodyguards?: number;
}

/** Same discrete accrual as accrue_turns in src/lib.rs. */
export function contractTurnsAt(
  s: Pick<ChainHireState, "turns" | "pendingBonusTurns" | "lastTurnTs" | "roundEnd">,
  now: number
): number {
  const effective = Math.min(now, s.roundEnd);
  if (effective <= s.lastTurnTs) return s.turns;
  const cycles = Math.floor((effective - s.lastTurnTs) / TURN_CYCLE_SECS);
  if (cycles <= 0) return s.turns;
  return Math.min(MAX_TURNS, s.turns + Math.min(cycles, MAX_TURNS) * TURNS_PER_CYCLE + s.pendingBonusTurns);
}

export function maxHire(
  ent: HireResources,
  unit: UnitType,
  options: { hireUsdcCost?: bigint; limit?: number; ended?: boolean } = {}
): number {
  const cost = options.hireUsdcCost ?? DEFAULT_HIRE_USDC_COST;
  const spec = UNIT_SPECS[unit];
  if (!spec || options.ended || ent.settled || !Number.isSafeInteger(ent.turns) || ent.turns <= 0 || cost <= 0n) return 0;
  const unlocked = ent.cash - ent.lockedCash;
  if (unlocked <= 0n) return 0;
  const byTurns = Math.floor(Math.min(ent.turns, U32_MAX) / spec.turnCost);
  const cashUnits = unlocked / cost;
  let limit = Math.max(0, Math.floor(options.limit ?? U32_MAX));
  const owned = unit === "hitman" ? ent.hitmen : unit === "thug" ? ent.thugs : ent.bodyguards;
  if (options.limit !== undefined && owned !== undefined) limit = Math.min(limit, Math.max(0, U32_MAX - owned));
  const byCash = cashUnits > BigInt(U32_MAX) ? U32_MAX : Number(cashUnits);
  return Math.max(0, Math.min(byTurns, byCash, limit));
}

export function chainMaxHire(s: ChainHireState | null, unit: UnitType): number {
  if (!s) return 0;
  return maxHire(
    {
      turns: contractTurnsAt(s, s.ledgerTime),
      cash: BigInt(s.cash),
      lockedCash: BigInt(s.lockedCash),
      settled: s.settled,
      hitmen: s.hitmen,
      thugs: s.thugs,
      bodyguards: s.bodyguards,
    },
    unit,
    { hireUsdcCost: BigInt(s.hireUsdcCost), limit: LIVE_MAX_HIRE_UNITS, ended: s.ledgerTime >= s.roundEnd }
  );
}

function uint(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}
function money(v: unknown): v is string {
  return typeof v === "string" && /^[0-9]{1,39}$/.test(v);
}

export function parseChainHireState(v: unknown): ChainHireState | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  for (const k of ["turns", "pendingBonusTurns", "lastTurnTs", "ledgerTime", "roundId", "roundEnd", "hitmen", "thugs", "bodyguards"]) {
    if (!uint(s[k])) return null;
  }
  for (const k of ["cash", "lockedCash", "hireUsdcCost"]) if (!money(s[k])) return null;
  if (typeof s.settled !== "boolean" || BigInt(s.cash as string) < BigInt(s.lockedCash as string) || BigInt(s.hireUsdcCost as string) <= 0n) return null;
  return s as unknown as ChainHireState;
}

export async function fetchChainHireState(): Promise<ChainHireState | null> {
  if (isJudgesPath()) return null;
  try {
    const r = await fetch("/api/custodial?hire=1", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) return null;
    const d = (await r.json()) as { hire_state?: unknown };
    return parseChainHireState(d.hire_state);
  } catch {
    return null;
  }
}

/** Display-only overlay; the saved local world and its solvency accounting stay intact. */
export function chainHireView(view: FogOfWarView, s: ChainHireState | null, elapsedSecs = 0): FogOfWarView {
  if (!s) {
    return {
      ...view,
      myEnterprise: { ...view.myEnterprise, turns: 0 },
    };
  }
  const now = Math.min(s.roundEnd, s.ledgerTime + Math.max(0, Math.floor(elapsedSecs)));
  const turns = contractTurnsAt(s, s.ledgerTime);
  const next = { ...view.myEnterprise };
  next.turns = turns;
  next.cash = BigInt(s.cash);
  next.lockedCash = BigInt(s.lockedCash);
  next.hitmen = s.hitmen;
  next.thugs = s.thugs;
  next.bodyguards = s.bodyguards;
  next.settled = s.settled;
  const cycles = Math.max(0, Math.floor((Math.min(s.ledgerTime, s.roundEnd) - s.lastTurnTs) / TURN_CYCLE_SECS));
  next.lastTurnTs = s.lastTurnTs + cycles * TURN_CYCLE_SECS;
  next.pendingBonusTurns = cycles > 0 ? 0 : s.pendingBonusTurns;
  return {
    ...view,
    myEnterprise: next,
    myUnlockedCash: next.cash - next.lockedCash,
    now,
    roundEnd: s.roundEnd,
    wallClockOffset: 0,
  };
}
