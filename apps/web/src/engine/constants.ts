// Exact Consolidated Constants for mobsters-enterprise (100% parity with src/types.rs)

export const PROJECT_NAME = "mobsters-enterprise" as const;

export const USDC_DECIMALS = 7;
export const ONE_USDC = 10_000_000n;

export const TURN_CYCLE_SECS = 600; // 10 minutes
export const TURNS_PER_CYCLE = 25;
export const STARTING_TURNS = 25;
export const MAX_TURNS = 1_500; // 10 hours (60 cycles * 25 turns)
export const MAX_PENDING_BONUS_TURNS = 100;

export const PROTECTION_DURATION_SECS = 43_200; // 12 hours (v2 contract parity)
export const ATTACK_COST_TURNS = 3;
export const ATTACK_PAIR_COOLDOWN_SECS = 3_600; // 1 hour per target
export const REVENGE_WINDOW_SECS = 43_200; // 12 hours
export const SCOUT_INTEL_TTL_SECS = 21_600; // 6 hours
export const SCOUT_TARGET_TIER_PENALTY_BPS = 500; // -5% per target tier above T1
export const SCOUT_MIN_EFFECTIVE_CHANCE_BPS = 1_500; // 15.00% floor
export const WIN_BONUS_BASE_POINTS = 100n * ONE_USDC;
export const DEFENSE_BONUS_BASE_POINTS = 100n * ONE_USDC;
export const SCORE_WEAK_TARGET_MIN_RATIO_BPS = 5_000n;
export const SCORE_MAX_POWER_RATIO_BPS = 20_000n;
export const ROUND_DURATION_SECS = 259_200; // 72 hours (3 days)

export const BOUNTY_COST_TURNS = 2;
export const BOUNTY_BONUS_TURNS = 100;
export const BOUNTY_COOLDOWN_SECS = 86_400; // 1 bounty claim per enterprise per 24h (all perk types)
export const BOUNTY_BOOST_DURATION_SECS = 300; // +15% attack/defense perk lasts 5 minutes
export const BOUNTY_BOOST_BPS = 11_500; // +15%, rounded down, never stacks

export const DEFAULT_HIRE_USDC_COST = 1_000_000n; // 0.10 USDC per unit
export const DEFAULT_BOUNTY_USDC_COST = 5_000_000n; // 0.50 USDC per bounty
export const DEFAULT_MIN_SCOUT_FEE = 5_000_000n; // 0.50 USDC min scout fee

export const BOT_THIEF_SIPHON_PCT = 3n;
export const BOT_THIEF_REBUILD_SLICE_PCT = 25n;
export const BOT_THIEF_DEFENSE_RATIO_PCT = 40;
export const BOT_THIEF_MIN_BODYGUARDS = 8;
export const BOT_THIEF_MIN_THUGS = 6;
export const BOT_THIEF_UNIT_REBUILD_COST = 10_000n; // 0.001 USDC
export const BOT_THIEF_MAX_REBUILD_PER_TICK = 2;
export const BOT_THIEF_DISGUISED_NAME = "Velvet Syndicate";

export const SCOUT_MIN_CHANCE_BPS = 3_500; // 35.00%
export const SCOUT_MAX_CHANCE_BPS = 8_500; // 85.00%
export const SCOUT_BPS_DENOMINATOR = 10_000;

export const MAX_NAME_LEN = 32;

export type UnitType = "hitman" | "thug" | "bodyguard";
export type AttackMethod = "drive_by" | "hack" | "invade_hq";
export type BountyReward = "bonus_turns" | "attack_boost" | "defense_boost";

export interface UnitSpec {
  id: UnitType;
  label: string;
  plural: string;
  turnCost: number;
  attack: number;
  defense: number;
  role: string;
}

export const UNIT_SPECS: Record<UnitType, UnitSpec> = {
  hitman: {
    id: "hitman",
    label: "Hitman",
    plural: "Hitmen",
    turnCost: 2,
    attack: 10,
    defense: 2,
    role: "Heavy raid specialist · High ATK, fragile DEF",
  },
  thug: {
    id: "thug",
    label: "Thug",
    plural: "Thugs",
    turnCost: 1,
    attack: 5,
    defense: 5,
    role: "Balanced street muscle · Required for Drive-by",
  },
  bodyguard: {
    id: "bodyguard",
    label: "Bodyguard",
    plural: "Bodyguards",
    turnCost: 2,
    attack: 2,
    defense: 10,
    role: "Vault fortress · Required for Hack",
  },
};

export interface AttackMethodSpec {
  id: AttackMethod;
  label: string;
  badge: string;
  unitRule: string;
  lootPct: bigint;
  attackerLossPct: number;
  defenderLossPct: number;
  riskTag: "Safest" | "Tactical" | "All-Out";
}

export const ATTACK_METHOD_SPECS: Record<AttackMethod, AttackMethodSpec> = {
  drive_by: {
    id: "drive_by",
    label: "Drive-by",
    badge: "6% Cash",
    unitRule: "Thugs only",
    lootPct: 6n,
    attackerLossPct: 10,
    defenderLossPct: 5,
    riskTag: "Safest",
  },
  hack: {
    id: "hack",
    label: "Hack",
    badge: "8% Cash",
    unitRule: "Bodyguards only",
    lootPct: 8n,
    attackerLossPct: 20,
    defenderLossPct: 10,
    riskTag: "Tactical",
  },
  invade_hq: {
    id: "invade_hq",
    label: "Invade HQ",
    badge: "15% Cash",
    unitRule: "Any mix of units",
    lootPct: 15n,
    attackerLossPct: 35,
    defenderLossPct: 25,
    riskTag: "All-Out",
  },
};

export function formatUsdc(stroops: bigint, decimals = 2): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / ONE_USDC;
  const frac = (abs % ONE_USDC).toString().padStart(USDC_DECIMALS, "0");
  const trimmed = decimals >= USDC_DECIMALS ? frac : frac.slice(0, decimals);
  return `${neg ? "-" : ""}$${whole.toLocaleString("en-US")}.${trimmed}`;
}

export function formatUsdcExact(stroops: bigint): string {
  return formatUsdc(stroops, 4);
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const remH = h % 24;
    return `${d}d ${remH}h ${m}m`;
  }
  if (h > 0) {
    return `${h}h ${m.toString().padStart(2, "0")}m`;
  }
  return `${m.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}`;
}


// Syndicate Rank Tier thresholds (100% parity with src/types.rs)
export type RankTier = 1 | 2 | 3 | 4 | 5;

export const RANK_TIER_2_MIN_POWER = 200;
export const RANK_TIER_3_MIN_POWER = 600;
export const RANK_TIER_4_MIN_POWER = 1_500;
export const RANK_TIER_5_MIN_POWER = 3_500;

export interface RankTierSpec {
  tier: RankTier;
  name: string;
  shortLabel: string;
  minPower: number;
  maxPower: number | null;
  rangeLabel: string;
}

export const RANK_TIER_SPECS: Record<RankTier, RankTierSpec> = {
  1: {
    tier: 1,
    name: "Street Runner",
    shortLabel: "T1 · Street Runner",
    minPower: 0,
    maxPower: 199,
    rangeLabel: "0 – 199",
  },
  2: {
    tier: 2,
    name: "Enforcer",
    shortLabel: "T2 · Enforcer",
    minPower: 200,
    maxPower: 599,
    rangeLabel: "200 – 599",
  },
  3: {
    tier: 3,
    name: "Capo",
    shortLabel: "T3 · Capo",
    minPower: 600,
    maxPower: 1_499,
    rangeLabel: "600 – 1,499",
  },
  4: {
    tier: 4,
    name: "Underboss",
    shortLabel: "T4 · Underboss",
    minPower: 1_500,
    maxPower: 3_499,
    rangeLabel: "1,500 – 3,499",
  },
  5: {
    tier: 5,
    name: "Don",
    shortLabel: "T5 · Don",
    minPower: 3_500,
    maxPower: null,
    rangeLabel: "3,500+",
  },
};

export const RANK_TIER_LIST: RankTierSpec[] = [
  RANK_TIER_SPECS[1],
  RANK_TIER_SPECS[2],
  RANK_TIER_SPECS[3],
  RANK_TIER_SPECS[4],
  RANK_TIER_SPECS[5],
];
