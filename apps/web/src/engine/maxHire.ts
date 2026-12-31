import { DEFAULT_HIRE_USDC_COST, MAX_TURNS, TURN_CYCLE_SECS, TURNS_PER_CYCLE, UNIT_SPECS, type UnitType } from "./constants";
import { computeAttackPower, computeDefensePower, computePowerRating, computeEffectivePower, computeRankTier, isShieldActive, isFinalShieldsDown, type FogOfWarView } from "./gameEngine";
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
  wins: number;
  losses: number;
  protectionUntil: number;
  peakPower: number;
  attackBoostUntil: number;
  defenseBoostUntil: number;
  roundStart: number;
  bountyPool: string;
  botThiefStash: string;
  name: string;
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
  for (const k of ["turns", "pendingBonusTurns", "lastTurnTs", "ledgerTime", "roundId", "roundEnd", "hitmen", "thugs", "bodyguards", "wins", "losses", "protectionUntil", "peakPower", "attackBoostUntil", "defenseBoostUntil", "roundStart"]) {
    if (!uint(s[k])) return null;
  }
  for (const k of ["cash", "lockedCash", "hireUsdcCost", "bountyPool", "botThiefStash"]) if (!money(s[k])) return null;
  if (typeof s.name !== "string" || s.name.length > 64) return null;
  if (typeof s.settled !== "boolean" || BigInt(s.cash as string) < BigInt(s.lockedCash as string) || BigInt(s.hireUsdcCost as string) <= 0n) return null;
  return s as unknown as ChainHireState;
}

export async function fetchChainHireState(wallet = false): Promise<ChainHireState | null> {
  if (isJudgesPath()) return null;
  try {
    const r = await fetch(wallet ? "/api/auth?live=1" : "/api/custodial?hire=1", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) return null;
    const d = (await r.json()) as { hire_state?: unknown };
    return parseChainHireState(d.hire_state);
  } catch {
    return null;
  }
}

/** Display-only overlay; the saved local world and its solvency accounting stay intact. */
export function chainHireView(view: FogOfWarView, s: ChainHireState | null, elapsedSecs = 0): FogOfWarView {
  const blank = { ...view.myEnterprise };
  if (!s) {
    blank.turns = 0;
    blank.cash = 0n;
    blank.lockedCash = 0n;
    blank.wins = 0;
    blank.losses = 0;
    blank.hitmen = 0;
    blank.thugs = 0;
    blank.bodyguards = 0;
    blank.peakPower = 0;
    blank.protectionUntil = 0;
    return {
      ...view,
      myEnterprise: blank,
      myUnlockedCash: 0n,
      myAttackPower: 0,
      myDefensePower: 0,
      myPowerRating: 0,
      myEffectivePower: 0,
      myPeakPower: 0,
      myStrategyScore: 0n,
      revengeExpiryByTarget: {},
      bountyPool: 0n,
      botThiefStash: 0n,
      visibleLogs: [],
      directory: view.directory.map((d) => ({ ...d, intel: null })),
    };
  }
  const now = Math.min(s.roundEnd, s.ledgerTime + Math.max(0, Math.floor(elapsedSecs)));
  const turns = contractTurnsAt(s, now);
  const next = { ...view.myEnterprise };
  next.turns = turns;
  next.cash = BigInt(s.cash);
  next.lockedCash = BigInt(s.lockedCash);
  next.hitmen = s.hitmen;
  next.thugs = s.thugs;
  next.bodyguards = s.bodyguards;
  next.settled = s.settled;
  next.wins = s.wins;
  next.losses = s.losses;
  next.protectionUntil = s.protectionUntil;
  next.peakPower = s.peakPower;
  next.attackBoostUntil = s.attackBoostUntil;
  next.defenseBoostUntil = s.defenseBoostUntil;
  if (s.name) next.name = s.name;
  const cycles = Math.max(0, Math.floor((Math.min(now, s.roundEnd) - s.lastTurnTs) / TURN_CYCLE_SECS));
  next.lastTurnTs = s.lastTurnTs + cycles * TURN_CYCLE_SECS;
  next.pendingBonusTurns = cycles > 0 ? 0 : s.pendingBonusTurns;
  const power = computePowerRating(next);
  return {
    ...view,
    roundId: s.roundId,
    roundStart: s.roundStart,
    myEnterprise: next,
    myUnlockedCash: next.cash - next.lockedCash,
    myAttackPower: computeAttackPower(next),
    myDefensePower: computeDefensePower(next),
    myPowerRating: power,
    myEffectivePower: computeEffectivePower(next),
    myPeakPower: Math.max(next.peakPower, power),
    myRankTier: computeRankTier(next),
    myStrategyScore: 0n,
    revengeExpiryByTarget: {},
    bountyPool: BigInt(s.bountyPool),
    botThiefStash: BigInt(s.botThiefStash),
    now,
    roundEnd: s.roundEnd,
    wallClockOffset: 0,
    myProtectionActive: isShieldActive(now, s.roundEnd, next.protectionUntil),
    finalShieldsDown: isFinalShieldsDown(now, s.roundEnd),
    visibleLogs: [],
    directory: view.directory.map((d) => ({ ...d, intel: null })),
  };
}
