import { ONE_USDC, formatUsdc } from "./constants";

// ---------------------------------------------------------------------------
// v2 Contract Constants (1:1 parity with src/types.rs on feat/v2-contract-jackpot)
// ---------------------------------------------------------------------------

export const V2_PROTECTION_DURATION_SECS = 43_200; // 12 hours
export const V2_FINAL_SHIELDS_DOWN_SECS = 86_400; // 24 hours
export const V2_ATTACK_COST_TURNS = 3;
export const V2_ATTACK_PAIR_COOLDOWN_SECS = 3_600; // 1 hour
export const V2_REVENGE_WINDOW_SECS = 43_200; // 12 hours
export const V2_SCOUT_INTEL_TTL_SECS = 21_600; // 6 hours

export const DEV_FEE_BPS = 1_000; // 10%
export const PLAYER_JACKPOT_BPS = 9_000; // 90%
export const BPS_DENOMINATOR = 10_000;

export interface TierWeightSpec {
  tier: 1 | 2 | 3 | 4 | 5;
  label: string;
  weightBps: number;
  weightPct: number;
}

/** Ordered high-to-low for UI display (sum of weightBps === 10_000 === 100%). */
export const TIER_JACKPOT_WEIGHTS: readonly TierWeightSpec[] = [
  { tier: 5, label: "Tier 5 · Don", weightBps: 3_500, weightPct: 35 },
  { tier: 4, label: "Tier 4 · Underboss", weightBps: 2_500, weightPct: 25 },
  { tier: 3, label: "Tier 3 · Capo", weightBps: 1_800, weightPct: 18 },
  { tier: 2, label: "Tier 2 · Enforcer", weightBps: 1_200, weightPct: 12 },
  { tier: 1, label: "Tier 1 · Street Runner", weightBps: 1_000, weightPct: 10 },
] as const;

export interface PublicLeaderEntry {
  name: string;
  strategyScore: string; // integer stroop-equivalent points as string
  peakTier: number;
  rivalId?: string; // present ONLY for authenticated in-game view, NEVER on public view
}

export interface TierLeaderboardRow {
  tier: 1 | 2 | 3 | 4 | 5;
  label: string;
  weightBps: number;
  weightPct: number;
  estimatedPrizeStroops: string;
  leaders: PublicLeaderEntry[];
}

export interface LeaderboardPayload {
  roundId: number;
  jackpotPoolStroops: string;
  devFeeBps: number;
  playerShareBps: number;
  tiers: TierLeaderboardRow[];
  updatedAt: number;
  v2Active: boolean;
}

export interface RaidBreakdownInput {
  attackerWon: boolean;
  viewerRole: "attacker" | "defender";
  cashStolenStroops: bigint;
  attackerScoreDelta: bigint;
  defenderScoreDelta: bigint;
  attackerLossesUnknown?: boolean;
  defenderLossesUnknown?: boolean;
  attackerLosses: { hitmen: number; thugs: number; bodyguards: number };
  defenderLosses: { hitmen: number; thugs: number; bodyguards: number };
  revengeUsed?: boolean;
  revengeGrantedUntil?: number;
  nowSec: number;
}

export interface RaidBreakdownSummary {
  pointsDeltaLabel: string;
  usdcDeltaLabel: string;
  attackerCrewLost: number;
  defenderCrewLost: number;
  revengeGranted: boolean;
  revengeActive: boolean;
  revengeRemainingSecs: number;
}

/** Strips HTML tags, angle brackets, quotes, and control chars so untrusted syndicate names can never XSS. */
export function sanitizeSyndicateName(raw: unknown): string {
  if (typeof raw !== "string") return "Unknown Syndicate";
  const cleaned = raw
    .replace(/<[^>]*>/g, "")
    .replace(/[<>"'&\x00-\x1F\x7F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32);
  return cleaned.length > 0 ? cleaned : "Unknown Syndicate";
}

/** Scout intel expires strictly at revealedAt + 6h (21,600s): 21,599s valid, 21,600s expired. */
export function isScoutIntelExpired(revealedAtSec: number, nowSec: number): boolean {
  return nowSec >= revealedAtSec + V2_SCOUT_INTEL_TTL_SECS;
}

/** Revenge window is strictly [0, 12h): 43,199s (11:59:59) active, 43,200s (12:00:00) expired. */
export function isRevengeActive(expiresAtSec: number, nowSec: number): boolean {
  return expiresAtSec > 0 && nowSec < expiresAtSec;
}

export function revengeRemainingSecs(expiresAtSec: number, nowSec: number): number {
  return isRevengeActive(expiresAtSec, nowSec) ? Math.max(0, Math.floor(expiresAtSec - nowSec)) : 0;
}

/** Computes exact per-tier estimated prizes (90% player share * tier weight) using BigInt floor math. */
export function computeTierPrizes(jackpotPoolStroops: bigint): TierLeaderboardRow[] {
  const safePool = jackpotPoolStroops > 0n ? jackpotPoolStroops : 0n;
  const playerPool = (safePool * BigInt(PLAYER_JACKPOT_BPS)) / BigInt(BPS_DENOMINATOR);
  return TIER_JACKPOT_WEIGHTS.map((spec) => {
    const prize = (playerPool * BigInt(spec.weightBps)) / BigInt(BPS_DENOMINATOR);
    return {
      tier: spec.tier,
      label: spec.label,
      weightBps: spec.weightBps,
      weightPct: spec.weightPct,
      estimatedPrizeStroops: prize.toString(),
      leaders: [],
    };
  });
}

export function safeBigInt(value: string | bigint | null | undefined): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "string" && /^-?\d{1,38}$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  return 0n;
}

export function formatStrategyScore(pointsStroops: string | bigint): string {
  const val = safeBigInt(pointsStroops);
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const whole = abs / ONE_USDC;
  const frac = (abs % ONE_USDC) / 100_000n; // 2 decimals
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${frac.toString().padStart(2, "0")} pts`;
}

export function formatRaidBreakdown(input: RaidBreakdownInput): RaidBreakdownSummary {
  const myDelta = input.viewerRole === "attacker" ? input.attackerScoreDelta : input.defenderScoreDelta;
  const pointsDeltaLabel =
    myDelta > 0n
      ? `+${formatStrategyScore(myDelta)}`
      : myDelta < 0n
        ? formatStrategyScore(myDelta)
        : "0.00 pts";

  let usdcDeltaLabel = "$0.00";
  if (input.cashStolenStroops > 0n) {
    usdcDeltaLabel =
      input.viewerRole === "attacker"
        ? `+${formatUsdc(input.cashStolenStroops)}`
        : `-${formatUsdc(input.cashStolenStroops)}`;
  }

  const attackerCrewLost =
    input.attackerLosses.hitmen + input.attackerLosses.thugs + input.attackerLosses.bodyguards;
  const defenderCrewLost =
    input.defenderLosses.hitmen + input.defenderLosses.thugs + input.defenderLosses.bodyguards;

  const grantedUntil = input.revengeGrantedUntil ?? 0;
  const revengeGranted = grantedUntil > 0;
  const revengeActive = isRevengeActive(grantedUntil, input.nowSec);

  return {
    pointsDeltaLabel,
    usdcDeltaLabel,
    attackerCrewLost,
    defenderCrewLost,
    revengeGranted,
    revengeActive,
    revengeRemainingSecs: revengeRemainingSecs(grantedUntil, input.nowSec),
  };
}
