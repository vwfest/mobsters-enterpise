import {
  ATTACK_COST_TURNS,
  ATTACK_METHOD_SPECS,
  ATTACK_PAIR_COOLDOWN_SECS,
  BOT_THIEF_DEFENSE_RATIO_PCT,
  BOT_THIEF_DISGUISED_NAME,
  BOT_THIEF_MAX_REBUILD_PER_TICK,
  BOT_THIEF_MIN_BODYGUARDS,
  BOT_THIEF_MIN_THUGS,
  BOT_THIEF_REBUILD_SLICE_PCT,
  BOT_THIEF_SIPHON_PCT,
  BOT_THIEF_UNIT_REBUILD_COST,
  BOUNTY_BONUS_TURNS,
  BOUNTY_COST_TURNS,
  BOUNTY_BOOST_BPS,
  BOUNTY_BOOST_DURATION_SECS,
  BOUNTY_COOLDOWN_SECS,
  DEFAULT_BOUNTY_USDC_COST,
  DEFAULT_HIRE_USDC_COST,
  DEFAULT_MIN_SCOUT_FEE,
  MAX_NAME_LEN,
  MAX_PENDING_BONUS_TURNS,
  MAX_TURNS,
  ONE_USDC,
  PROTECTION_DURATION_SECS,
  RANK_TIER_2_MIN_POWER,
  RANK_TIER_3_MIN_POWER,
  RANK_TIER_4_MIN_POWER,
  RANK_TIER_5_MIN_POWER,
  RANK_TIER_SPECS,
  ROUND_DURATION_SECS,
  DEFENSE_BONUS_BASE_POINTS,
  REVENGE_WINDOW_SECS,
  SCORE_MAX_POWER_RATIO_BPS,
  SCORE_WEAK_TARGET_MIN_RATIO_BPS,
  SCOUT_BPS_DENOMINATOR,
  SCOUT_INTEL_TTL_SECS,
  SCOUT_MAX_CHANCE_BPS,
  SCOUT_MIN_CHANCE_BPS,
  SCOUT_MIN_EFFECTIVE_CHANCE_BPS,
  SCOUT_TARGET_TIER_PENALTY_BPS,
  WIN_BONUS_BASE_POINTS,
  STARTING_TURNS,
  TURN_CYCLE_SECS,
  TURNS_PER_CYCLE,
  UNIT_SPECS,
  type AttackMethod,
  type BountyReward,
  type RankTier,
  type UnitType,
} from "./constants";
import {
  appendAttackHistory,
  applySeedRecords,
  buildAttackHistoryEntry,
  createSeedAttackHistory,
  type AttackHistoryEntry,
} from "./attackHistory";

export interface UnitForce {
  hitmen: number;
  thugs: number;
  bodyguards: number;
}

export interface Enterprise {
  id: string;
  name: string;
  roundId: number;
  cash: bigint;
  lockedCash: bigint;
  turns: number;
  pendingBonusTurns: number;
  lastTurnTs: number;
  protectionUntil: number;
  hitmen: number;
  thugs: number;
  bodyguards: number;
  settled: boolean;
  wins: number;
  losses: number;
  /** Highest Offense + Defense power reached in the current round (anti-smurf floor: max(current, peak / 2)). */
  peakPower: number;
  /** Timestamp of the last bounty claim (0 if never this round); shared 24h cooldown across perks. */
  lastBountyClaimTs: number;
  /** Timestamp of the last DefenseBoost claim (0 if never this round); separate 24h cooldown. */
  lastDefenseClaimTs: number;
  /** Timestamp until which the +15% attack perk is active (0 if none). Private to the owner. */
  attackBoostUntil: number;
  /** Timestamp until which the +15% defense perk is active (0 if none). Private to the owner. */
  defenseBoostUntil: number;
  /** v2 Strategy Score accumulators (stroop-equivalent units; spending earns 0). */
  raidLootWon?: bigint;
  raidLootLost?: bigint;
  combatBonusWon?: bigint;
  combatBonusLost?: bigint;
  /** True only for player-created/playable profiles; false for hidden Bot Thief. Never exposed in public views. */
  isPlayable: boolean;
}

/** Fog-of-war safe public listing — hides exact USDC balance, defense power, and Bot Thief identity. */
export interface PublicEnterprise {
  id: string;
  name: string;
  roundId: number;
  protectionUntil: number;
  settled: boolean;
  wins: number;
  losses: number;
  /** Public Syndicate Rank Tier (1..=5) without exposing exact defense power or cash. */
  rankTier: RankTier;
  /** Boost glow expiry timestamps, intentionally public (matches contract PublicEnterprise). */
  attackBoostUntil: number;
  defenseBoostUntil: number;
}

export interface ScoutIntel {
  targetId: string;
  defensePower: number;
  cash: bigint;
  revealedAt: number;
  source: "scout" | "attack";
}

export interface GameLogEntry {
  id: string;
  ts: number;
  viewerId: string | "global";
  kind: "info" | "success" | "danger" | "gold";
  title: string;
  detail: string;
}

export interface GameWorld {
  schemaVersion: 1;
  roundId: number;
  roundStart: number;
  roundEnd: number;
  now: number;
  /** Real-time anchor (ms). Optional for saves created before live turn regeneration. */
  wallClockSyncedAtMs?: number;
  botThiefId: string;
  hireUsdcCost: bigint;
  bountyUsdcCost: bigint;
  minScoutFee: bigint;
  contractUsdcBalance: bigint;
  bountyPool: bigint;
  botThiefRebuildBudget: bigint;
  scoutNonce: number;
  activeProfileId: string;
  enterprises: Record<string, Enterprise>;
  enterpriseOrder: string[];
  /** Strict per-viewer intel map: intelByViewer[viewerId][targetId] */
  intelByViewer: Record<string, Record<string, ScoutIntel>>;
  logs: GameLogEntry[];
  /** Past Attacks battle log, newest-first, capped at 100. Optional for pre-history saves. */
  attackHistory?: AttackHistoryEntry[];
  /** v2 1-hour per-target attack cooldowns: key = "attackerId:defenderId", value = expiry sec. */
  pairCooldowns?: Record<string, number>;
  /** v2 12-hour Revenge rights: key = "defenderId:attackerId", value = expiry sec. */
  revengeRights?: Record<string, number>;
}

export interface SolvencyReport {
  contractUsdcBalance: bigint;
  totalPlayerCash: bigint;
  bountyPool: bigint;
  botThiefRebuildBudget: bigint;
  requiredBalance: bigint;
  isSolvent: boolean;
  exactMatch: boolean;
}

export interface FogOfWarView {
  roundId: number;
  roundStart: number;
  roundEnd: number;
  now: number;
  bountyPool: bigint;
  /** Anonymous jackpot amount only; never identifies the holder. */
  botThiefStash: bigint;
  myEnterprise: Enterprise;
  myAttackPower: number;
  myDefensePower: number;
  myPowerRating: number;
  myEffectivePower: number;
  myPeakPower: number;
  myRankTier: RankTier;
  myStrategyScore: bigint;
  revengeExpiryByTarget: Record<string, number>;
  myUnlockedCash: bigint;
  myNextTurnInSecs: number;
  wallClockOffset: number;
  myProtectionActive: boolean;
  /** True during the final 24h of the round, when all new-enterprise shields are down. */
  finalShieldsDown: boolean;
  /** Public directory — Bot Thief looks 100% identical to human syndicates. */
  directory: Array<{
    publicInfo: PublicEnterprise;
    isSelf: boolean;
    protectionActive: boolean;
    intel: ScoutIntel | null;
    canRaidByRank: boolean;
    rankStatus: "in_range" | "punching_up" | "protected";
  }>;
  /** Only logs visible to the active viewer or global non-secret logs. */
  visibleLogs: GameLogEntry[];
  solvency: SolvencyReport;
}

export interface AttackOutcome {
  attackerWon: boolean;
  attackPower: number;
  revealedDefensePower: number | null;
  revealedDefenderCash: bigint | null;
  cashStolen: bigint;
  jackpotPayout: bigint;
  attackerLosses: UnitForce;
  defenderLosses: UnitForce;
  protectionForfeited: boolean;
}

export interface ScoutOutcome {
  succeeded: boolean;
  chanceBps: number;
  rollBps: number;
  feePaid: bigint;
  intel: ScoutIntel | null;
}

/** Sanitizes syndicate names: strips HTML/control chars, collapses whitespace, enforces MAX_NAME_LEN. */
export function sanitizeName(raw: string): string {
  const withoutTags = raw.replace(/<[^>]*>/g, "");
  const withoutDangerous = withoutTags.replace(/[<>\u0000-\u001F\u007F"'\`]/g, "");
  const collapsed = withoutDangerous.replace(/\s+/g, " ").trim();
  return collapsed.slice(0, MAX_NAME_LEN);
}

export function computeAttackPower(force: UnitForce): number {
  return (
    force.hitmen * UNIT_SPECS.hitman.attack +
    force.thugs * UNIT_SPECS.thug.attack +
    force.bodyguards * UNIT_SPECS.bodyguard.attack
  );
}

export function computeDefensePower(ent: Pick<Enterprise, "hitmen" | "thugs" | "bodyguards">): number {
  return (
    ent.hitmen * UNIT_SPECS.hitman.defense +
    ent.thugs * UNIT_SPECS.thug.defense +
    ent.bodyguards * UNIT_SPECS.bodyguard.defense
  );
}

/** Total Offense + Defense power rating (Hitman: 12, Thug: 10, Bodyguard: 12). */
export function computePowerRating(
  ent: Pick<Enterprise, "hitmen" | "thugs" | "bodyguards">
): number {
  return computeAttackPower(ent) + computeDefensePower(ent);
}

/** Anti-smurfing effective power: max(currentPower, Math.floor(peakPower / 2)). */
export function computeEffectivePower(
  ent: Pick<Enterprise, "hitmen" | "thugs" | "bodyguards" | "peakPower">
): number {
  const current = computePowerRating(ent);
  const peak = typeof ent.peakPower === "number" && Number.isFinite(ent.peakPower) ? ent.peakPower : current;
  return Math.max(current, Math.floor(peak / 2));
}

/** Maps an effective power rating to one of the 5 public Syndicate Rank Tiers. */
export function rankTierFromPower(effectivePower: number): RankTier {
  if (effectivePower >= RANK_TIER_5_MIN_POWER) return 5;
  if (effectivePower >= RANK_TIER_4_MIN_POWER) return 4;
  if (effectivePower >= RANK_TIER_3_MIN_POWER) return 3;
  if (effectivePower >= RANK_TIER_2_MIN_POWER) return 2;
  return 1;
}

/** Computes an enterprise's public Syndicate Rank Tier (1..=5). */
export function computeRankTier(
  ent: Pick<Enterprise, "hitmen" | "thugs" | "bodyguards" | "peakPower">
): RankTier {
  return rankTierFromPower(computeEffectivePower(ent));
}

/**
 * Syndicate Rank fair-play rule:
 * - Downward protection (±1 tier): attackerTier <= defenderTier + 1
 * - Punching UP is always allowed (attackerTier < defenderTier)
 * - Disguised Bot Thief is exempt so every tier can compete for the jackpot
 */
export function canAttackByRank(
  attacker: Pick<Enterprise, "hitmen" | "thugs" | "bodyguards" | "peakPower">,
  defender: Pick<Enterprise, "hitmen" | "thugs" | "bodyguards" | "peakPower">,
  defenderIsBotThief: boolean
): boolean {
  if (defenderIsBotThief) return true;
  return computeRankTier(attacker) <= computeRankTier(defender) + 1;
}

export function totalUnits(ent: Pick<Enterprise, "hitmen" | "thugs" | "bodyguards">): number {
  return ent.hitmen + ent.thugs + ent.bodyguards;
}

/** Exact ceiling casualty math matching src/combat.rs: ceil(count * lossPct / 100), clamped to count. */
export function calcUnitLoss(count: number, lossPct: number): number {
  if (count <= 0 || lossPct <= 0) return 0;
  return Math.min(count, Math.floor((count * lossPct + 99) / 100));
}

/** Exact v2 Strategy Score matching src/combat.rs: max(0, net_loot + net_bonus). */
export function computeStrategyScore(
  ent: Pick<Enterprise, "raidLootWon" | "raidLootLost" | "combatBonusWon" | "combatBonusLost">
): bigint {
  const netLoot = (ent.raidLootWon ?? 0n) - (ent.raidLootLost ?? 0n);
  const netBonus = (ent.combatBonusWon ?? 0n) - (ent.combatBonusLost ?? 0n);
  const total = netLoot + netBonus;
  return total > 0n ? total : 0n;
}

/** Exact v2 power-weighted combat bonus matching src/combat.rs. */
export function computePowerWeightedBonus(
  basePoints: bigint,
  oppPower: number,
  selfPower: number,
  isRevenge: boolean
): bigint {
  if (oppPower <= 0) return isRevenge ? basePoints : 0n;
  const bpsDenom = 10_000n;
  const ratioBps =
    selfPower <= 0
      ? SCORE_MAX_POWER_RATIO_BPS
      : (BigInt(oppPower) * bpsDenom) / BigInt(selfPower);
  let effectiveBps: bigint;
  if (isRevenge) {
    effectiveBps =
      ratioBps < bpsDenom
        ? bpsDenom
        : ratioBps > SCORE_MAX_POWER_RATIO_BPS
          ? SCORE_MAX_POWER_RATIO_BPS
          : ratioBps;
  } else if (ratioBps < SCORE_WEAK_TARGET_MIN_RATIO_BPS) {
    return 0n;
  } else {
    effectiveBps = ratioBps > SCORE_MAX_POWER_RATIO_BPS ? SCORE_MAX_POWER_RATIO_BPS : ratioBps;
  }
  return (basePoints * effectiveBps) / bpsDenom;
}

/** Exact target-tier-adjusted scout probability in basis points (1500..=8500) matching src/lib.rs. */
export function computeScoutChanceBps(
  feeUsdc: bigint,
  minFee: bigint = DEFAULT_MIN_SCOUT_FEE,
  targetRankTier: number = 1
): number {
  if (feeUsdc < minFee) {
    throw new Error("Scout fee is below the 0.50 USDC minimum.");
  }
  const maxFee = minFee * 10n;
  let baseBps: number;
  if (feeUsdc >= maxFee) {
    baseBps = SCOUT_MAX_CHANCE_BPS;
  } else {
    const spanFee = maxFee - minFee;
    const extraFee = feeUsdc - minFee;
    const spanBps = BigInt(SCOUT_MAX_CHANCE_BPS - SCOUT_MIN_CHANCE_BPS);
    const bonusBps = Number((extraFee * spanBps) / spanFee);
    baseBps = SCOUT_MIN_CHANCE_BPS + bonusBps;
  }
  const tier = Number.isFinite(targetRankTier) ? Math.max(1, Math.floor(targetRankTier)) : 1;
  const penalty = (tier - 1) * SCOUT_TARGET_TIER_PENALTY_BPS;
  return Math.max(SCOUT_MIN_EFFECTIVE_CHANCE_BPS, Math.min(SCOUT_MAX_CHANCE_BPS, baseBps - penalty));
}

/** Deterministic PRNG mix for scout rolls (or test-injectable roll). */
export function computeScoutRollBps(now: number, nonce: number, feeUsdc: bigint): number {
  let x = BigInt(now) * 0x9e3779b97f4a7c15n ^ (BigInt(nonce + 1) * 0xbf58476d1ce4e5b9n) ^ feeUsdc;
  x ^= x >> 30n;
  x = (x * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
  x ^= x >> 27n;
  x = (x * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  x ^= x >> 31n;
  return Number(x % BigInt(SCOUT_BPS_DENOMINATOR));
}

function cloneWorld(world: GameWorld): GameWorld {
  const enterprises: Record<string, Enterprise> = {};
  for (const [k, v] of Object.entries(world.enterprises)) {
    enterprises[k] = { ...v };
  }
  const intelByViewer: Record<string, Record<string, ScoutIntel>> = {};
  for (const [vId, map] of Object.entries(world.intelByViewer)) {
    intelByViewer[vId] = {};
    for (const [tId, intel] of Object.entries(map)) {
      intelByViewer[vId][tId] = { ...intel };
    }
  }
  return {
    ...world,
    enterprises,
    enterpriseOrder: [...world.enterpriseOrder],
    intelByViewer,
    logs: [...world.logs],
    attackHistory: Array.isArray(world.attackHistory) ? [...world.attackHistory] : [],
    pairCooldowns: world.pairCooldowns ? { ...world.pairCooldowns } : {},
    revengeRights: world.revengeRights ? { ...world.revengeRights } : {},
  };
}

function pushLog(
  world: GameWorld,
  viewerId: string | "global",
  kind: GameLogEntry["kind"],
  title: string,
  detail: string
): void {
  world.logs.unshift({
    id: `${world.now}-${world.logs.length}-${Math.abs(title.length * 31 + detail.length)}`,
    ts: world.now,
    viewerId,
    kind,
    title,
    detail,
  });
  if (world.logs.length > 60) {
    world.logs.length = 60;
  }
}

/** Lazy 10-minute turn accrual capped at 1,500 turns (10 hours), matching src/lib.rs. */
export function accrueTurns(ent: Enterprise, now: number, roundEnd: number): void {
  const effectiveNow = Math.min(now, roundEnd);
  if (effectiveNow <= ent.lastTurnTs) return;
  const elapsed = effectiveNow - ent.lastTurnTs;
  const cycles = Math.floor(elapsed / TURN_CYCLE_SECS);
  if (cycles <= 0) return;

  const boundedCycles = Math.min(cycles, MAX_TURNS);
  const baseTurns = boundedCycles * TURNS_PER_CYCLE;
  const bonus = ent.pendingBonusTurns;
  ent.pendingBonusTurns = 0;

  ent.turns = Math.min(MAX_TURNS, ent.turns + baseTurns + bonus);
  ent.lastTurnTs += cycles * TURN_CYCLE_SECS;
}

export interface TurnCountdown {
  isMaxed: boolean;
  roundEnded: boolean;
  secsToNextCycle: number;
  secsToMaxTurns: number;
  maxOutTimestamp: number;
}

/** Exact regeneration forecast for an enterprise already accrued up to `now`. */
export function computeTurnCountdown(
  ent: Pick<Enterprise, "turns" | "pendingBonusTurns" | "lastTurnTs">,
  now: number,
  roundEnd: number
): TurnCountdown {
  const isMaxed = ent.turns >= MAX_TURNS;
  const roundEnded = now >= roundEnd;
  if (isMaxed || roundEnded) {
    return { isMaxed, roundEnded, secsToNextCycle: 0, secsToMaxTurns: 0, maxOutTimestamp: now };
  }

  const elapsed = Math.max(0, now - ent.lastTurnTs);
  const beforeCycleStart = Math.max(0, ent.lastTurnTs - now);
  const secsToNextCycle = Math.ceil(
    beforeCycleStart + TURN_CYCLE_SECS - (elapsed % TURN_CYCLE_SECS)
  );
  const firstCycleGain = TURNS_PER_CYCLE + ent.pendingBonusTurns;
  let secsToMaxTurns = secsToNextCycle;
  if (ent.turns + firstCycleGain < MAX_TURNS) {
    const remainingAfterFirst = MAX_TURNS - (ent.turns + firstCycleGain);
    const extraCycles = Math.ceil(remainingAfterFirst / TURNS_PER_CYCLE);
    secsToMaxTurns += extraCycles * TURN_CYCLE_SECS;
  }
  return {
    isMaxed,
    roundEnded,
    secsToNextCycle,
    secsToMaxTurns,
    maxOutTimestamp: now + secsToMaxTurns,
  };
}

function computeBotThiefTargetUnits(world: GameWorld): { targetBg: number; targetThugs: number } {
  let totalDef = 0;
  let humanCount = 0;
  for (const id of world.enterpriseOrder) {
    if (id === world.botThiefId) continue;
    const ent = world.enterprises[id];
    if (ent && !ent.settled) {
      totalDef += computeDefensePower(ent);
      humanCount += 1;
    }
  }

  const avgDef = humanCount > 0 ? Math.floor(totalDef / humanCount) : 0;
  const targetDef = Math.floor((avgDef * BOT_THIEF_DEFENSE_RATIO_PCT) / 100);
  const minDef =
    BOT_THIEF_MIN_BODYGUARDS * UNIT_SPECS.bodyguard.defense +
    BOT_THIEF_MIN_THUGS * UNIT_SPECS.thug.defense;

  if (targetDef <= minDef) {
    return { targetBg: BOT_THIEF_MIN_BODYGUARDS, targetThugs: BOT_THIEF_MIN_THUGS };
  }

  const extraDef = targetDef - minDef;
  const extraBg = Math.floor(extraDef / UNIT_SPECS.bodyguard.defense);
  const rem = extraDef % UNIT_SPECS.bodyguard.defense;
  const extraThugs = rem >= UNIT_SPECS.thug.defense ? 1 : 0;

  return {
    targetBg: BOT_THIEF_MIN_BODYGUARDS + extraBg,
    targetThugs: BOT_THIEF_MIN_THUGS + extraThugs,
  };
}

function rebuildBotThiefStep(world: GameWorld): number {
  const bot = world.enterprises[world.botThiefId];
  if (!bot || bot.settled) return 0;

  const { targetBg, targetThugs } = computeBotThiefTargetUnits(world);
  let rebuilt = 0;

  while (
    rebuilt < BOT_THIEF_MAX_REBUILD_PER_TICK &&
    world.botThiefRebuildBudget >= BOT_THIEF_UNIT_REBUILD_COST
  ) {
    if (bot.bodyguards < targetBg) {
      bot.bodyguards += 1;
    } else if (bot.thugs < targetThugs) {
      bot.thugs += 1;
    } else {
      break;
    }
    world.botThiefRebuildBudget -= BOT_THIEF_UNIT_REBUILD_COST;
    world.bountyPool += BOT_THIEF_UNIT_REBUILD_COST;
    rebuilt += 1;
  }

  if (rebuilt > 0) {
    const power = computePowerRating(bot);
    if (power > bot.peakPower) bot.peakPower = power;
  }

  return rebuilt;
}

/** Exact 3% Bot Thief siphon + 97% bounty pool split matching src/lib.rs. */
function routeSpendWithBotThiefSiphon(world: GameWorld, usdcSpent: bigint): void {
  const siphon = (usdcSpent * BOT_THIEF_SIPHON_PCT) / 100n;
  const toBountyPool = usdcSpent - siphon;
  world.bountyPool += toBountyPool;

  if (siphon > 0n) {
    const bot = world.enterprises[world.botThiefId];
    if (bot && !bot.settled) {
      const { targetBg, targetThugs } = computeBotThiefTargetUnits(world);
      const needsRebuild = bot.bodyguards < targetBg || bot.thugs < targetThugs;
      const rebuildSlice = needsRebuild ? (siphon * BOT_THIEF_REBUILD_SLICE_PCT) / 100n : 0n;
      const potSlice = siphon - rebuildSlice;

      if (rebuildSlice > 0n) {
        world.botThiefRebuildBudget += rebuildSlice;
      }
      if (potSlice > 0n) {
        bot.cash += potSlice;
      }
      rebuildBotThiefStep(world);
    } else {
      world.bountyPool += siphon;
    }
  }
}

export function checkSolvency(world: GameWorld): SolvencyReport {
  let totalPlayerCash = 0n;
  for (const id of world.enterpriseOrder) {
    const ent = world.enterprises[id];
    if (ent) totalPlayerCash += ent.cash;
  }
  const requiredBalance = totalPlayerCash + world.bountyPool + world.botThiefRebuildBudget;
  return {
    contractUsdcBalance: world.contractUsdcBalance,
    totalPlayerCash,
    bountyPool: world.bountyPool,
    botThiefRebuildBudget: world.botThiefRebuildBudget,
    requiredBalance,
    isSolvent: world.contractUsdcBalance >= requiredBalance,
    exactMatch: world.contractUsdcBalance === requiredBalance,
  };
}

/** Creates a fresh, pre-seeded multi-profile world ready for instant play & testing. */
export function createInitialWorld(
  startTs = Math.floor(Date.now() / 1000),
  options?: { seedHistory?: boolean }
): GameWorld {
  const botId = "ent_velvet_syndicate";
  const crimsonId = "ent_crimson_cartel";
  const harborId = "ent_harbor_syndicate";

  const initialBountyPool = 50n * ONE_USDC;
  const crimsonDeposit = 100n * ONE_USDC;
  const harborDeposit = 100n * ONE_USDC;

  const world: GameWorld = {
    schemaVersion: 1,
    roundId: 1,
    roundStart: startTs,
    roundEnd: startTs + ROUND_DURATION_SECS,
    now: startTs,
    botThiefId: botId,
    hireUsdcCost: DEFAULT_HIRE_USDC_COST,
    bountyUsdcCost: DEFAULT_BOUNTY_USDC_COST,
    minScoutFee: DEFAULT_MIN_SCOUT_FEE,
    contractUsdcBalance: initialBountyPool + crimsonDeposit + harborDeposit,
    bountyPool: initialBountyPool,
    botThiefRebuildBudget: 0n,
    scoutNonce: 0,
    activeProfileId: crimsonId,
    enterprises: {
      [botId]: {
        id: botId,
        name: BOT_THIEF_DISGUISED_NAME,
        roundId: 1,
        cash: 0n,
        lockedCash: 0n,
        turns: 0,
        pendingBonusTurns: 0,
        lastTurnTs: startTs,
        protectionUntil: startTs + PROTECTION_DURATION_SECS,
        hitmen: 0,
        thugs: BOT_THIEF_MIN_THUGS,
        bodyguards: BOT_THIEF_MIN_BODYGUARDS,
        settled: false,
        wins: 0,
        losses: 0,
        peakPower: BOT_THIEF_MIN_THUGS * 10 + BOT_THIEF_MIN_BODYGUARDS * 12,
        lastBountyClaimTs: 0,
        lastDefenseClaimTs: 0,
        attackBoostUntil: 0,
        defenseBoostUntil: 0,
        isPlayable: false,
      },
      [crimsonId]: {
        id: crimsonId,
        name: "Crimson Cartel",
        roundId: 1,
        cash: crimsonDeposit,
        lockedCash: 0n,
        turns: STARTING_TURNS,
        pendingBonusTurns: 0,
        lastTurnTs: startTs,
        protectionUntil: startTs + PROTECTION_DURATION_SECS,
        hitmen: 0,
        thugs: 0,
        bodyguards: 0,
        settled: false,
        wins: 0,
        losses: 0,
        peakPower: 0,
        lastBountyClaimTs: 0,
        lastDefenseClaimTs: 0,
        attackBoostUntil: 0,
        defenseBoostUntil: 0,
        isPlayable: true,
      },
      [harborId]: {
        id: harborId,
        name: "Harbor Syndicate",
        roundId: 1,
        cash: harborDeposit,
        lockedCash: 0n,
        turns: STARTING_TURNS,
        pendingBonusTurns: 0,
        lastTurnTs: startTs,
        protectionUntil: startTs + PROTECTION_DURATION_SECS,
        hitmen: 0,
        thugs: 0,
        bodyguards: 0,
        settled: false,
        wins: 0,
        losses: 0,
        peakPower: 0,
        lastBountyClaimTs: 0,
        lastDefenseClaimTs: 0,
        attackBoostUntil: 0,
        defenseBoostUntil: 0,
        isPlayable: true,
      },
    },
    enterpriseOrder: [botId, crimsonId, harborId],
    intelByViewer: {
      [crimsonId]: {},
      [harborId]: {},
    },
    logs: [],
  };

  // Seed initial realistic hiring so both profiles have starting crews and Bot Thief has a real siphon pot.
  let seeded = hireUnits(world, crimsonId, "hitman", 5);
  seeded = hireUnits(seeded, crimsonId, "thug", 5);
  seeded = hireUnits(seeded, harborId, "bodyguard", 6);
  seeded = hireUnits(seeded, harborId, "thug", 4);

  pushLog(
    seeded,
    "global",
    "gold",
    "Round #1 Opened",
    "72-hour syndicate round live. 12h protection active; all rival vaults & defenses are under fog-of-war."
  );

  if (options?.seedHistory !== false) {
    // Seed a realistic demo battle log and matching W/L records so Past Attacks is alive on first load.
    const seedHistory = createSeedAttackHistory(seeded);
    applySeedRecords(seeded, seedHistory);
    seeded.attackHistory = seedHistory;
  } else {
    seeded.attackHistory = [];
  }

  return seeded;
}

/**
 * Final-24h rule: during the last 24 hours of a round (now >= roundEnd - 24h) every
 * 24-hour new-enterprise shield is down, so anyone can be raided. Syndicate Rank
 * (+/-1 tier) protection is unchanged. Mirrors final_shields_down in the contract.
 */
export const FINAL_SHIELDS_DOWN_SECS = 86_400;

export function isFinalShieldsDown(now: number, roundEnd: number): boolean {
  if (!Number.isFinite(now) || !Number.isFinite(roundEnd)) return false;
  return now >= roundEnd - FINAL_SHIELDS_DOWN_SECS && now < roundEnd;
}

/** True when an enterprise's 24h shield actually blocks raids right now. */
export function isShieldActive(
  now: number,
  roundEnd: number,
  protectionUntil: number
): boolean {
  return !isFinalShieldsDown(now, roundEnd) && now < protectionUntil;
}

export function createProfile(world: GameWorld, rawName: string, initialDeposit: bigint): GameWorld {
  if (world.now >= world.roundEnd) {
    throw new Error("Round has ended. Start a new round before creating a syndicate.");
  }
  const name = sanitizeName(rawName);
  if (!name) {
    throw new Error("Enter a valid syndicate name (1–32 characters).");
  }
  if (initialDeposit <= 0n) {
    throw new Error("Initial USDC deposit must be greater than $0.00.");
  }
  const duplicate = Object.values(world.enterprises).some(
    (e) => e.name.toLowerCase() === name.toLowerCase()
  );
  if (duplicate) {
    throw new Error("A syndicate with that name already exists in this round.");
  }

  const next = cloneWorld(world);
  const id = `ent_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${next.enterpriseOrder.length + 1}`;
  next.enterprises[id] = {
    id,
    name,
    roundId: next.roundId,
    cash: initialDeposit,
    lockedCash: 0n,
    turns: STARTING_TURNS,
    pendingBonusTurns: 0,
    lastTurnTs: next.now,
    protectionUntil: isFinalShieldsDown(next.now, next.roundEnd)
      ? next.now
      : next.now + PROTECTION_DURATION_SECS,
    hitmen: 0,
    thugs: 0,
    bodyguards: 0,
    settled: false,
    wins: 0,
    losses: 0,
    peakPower: 0,
    lastBountyClaimTs: 0,
    lastDefenseClaimTs: 0,
    attackBoostUntil: 0,
    defenseBoostUntil: 0,
    isPlayable: true,
  };
  next.enterpriseOrder.push(id);
  next.intelByViewer[id] = {};
  next.contractUsdcBalance += initialDeposit;
  next.activeProfileId = id;

  pushLog(
    next,
    id,
    "success",
    `${name} Founded`,
    "Deposited Testnet USDC into vault with 12h protection and 25 starting turns."
  );
  return next;
}

export function switchProfile(world: GameWorld, profileId: string): GameWorld {
  const ent = world.enterprises[profileId];
  if (!ent || !ent.isPlayable) {
    throw new Error("Selected profile is not a playable syndicate.");
  }
  const next = cloneWorld(world);
  next.activeProfileId = profileId;
  return next;
}

export function deleteProfile(world: GameWorld, profileId: string): GameWorld {
  const ent = world.enterprises[profileId];
  if (!ent || !ent.isPlayable) {
    throw new Error("Cannot delete this syndicate.");
  }
  const playableIds = world.enterpriseOrder.filter((id) => world.enterprises[id]?.isPlayable);
  if (playableIds.length <= 1) {
    throw new Error("At least one playable profile must remain.");
  }

  const next = cloneWorld(world);
  // Refund profile's vault back out of contract balance so 1:1 solvency stays exact.
  next.contractUsdcBalance -= ent.cash;
  delete next.enterprises[profileId];
  next.enterpriseOrder = next.enterpriseOrder.filter((id) => id !== profileId);
  delete next.intelByViewer[profileId];
  for (const map of Object.values(next.intelByViewer)) {
    delete map[profileId];
  }
  if (next.activeProfileId === profileId) {
    next.activeProfileId = next.enterpriseOrder.find((id) => next.enterprises[id]?.isPlayable)!;
  }
  return next;
}

export function depositCash(world: GameWorld, ownerId: string, amount: bigint): GameWorld {
  if (world.now >= world.roundEnd) throw new Error("Round has ended.");
  if (amount <= 0n) throw new Error("Deposit amount must be positive.");
  const next = cloneWorld(world);
  const ent = next.enterprises[ownerId];
  if (!ent || !ent.isPlayable || ent.settled) throw new Error("Syndicate not active.");
  ent.cash += amount;
  next.contractUsdcBalance += amount;
  pushLog(next, ownerId, "success", "Vault Deposit", `Deposited ${Number(amount) / 1e7} USDC into vault.`);
  return next;
}

export function lockCash(world: GameWorld, ownerId: string, amount: bigint): GameWorld {
  if (world.now >= world.roundEnd) throw new Error("Round has ended.");
  if (amount < 0n) throw new Error("Lock amount cannot be negative.");
  const next = cloneWorld(world);
  const ent = next.enterprises[ownerId];
  if (!ent || !ent.isPlayable || ent.settled) throw new Error("Syndicate not active.");
  if (amount > ent.cash) throw new Error("Cannot lock more USDC than currently in vault.");
  ent.lockedCash = amount;
  pushLog(next, ownerId, "info", "Vault Lock Updated", `Locked USDC set to ${Number(amount) / 1e7} USDC.`);
  return next;
}

export function withdrawCash(world: GameWorld, ownerId: string, amount: bigint): GameWorld {
  if (amount <= 0n) throw new Error("Withdraw amount must be positive.");
  const next = cloneWorld(world);
  const ent = next.enterprises[ownerId];
  if (!ent || !ent.isPlayable || ent.settled) throw new Error("Syndicate not active.");
  const unlocked = ent.cash - ent.lockedCash;
  if (amount > unlocked) {
    throw new Error("Insufficient unlocked USDC. Unlock funds before withdrawing.");
  }
  ent.cash -= amount;
  next.contractUsdcBalance -= amount;
  pushLog(next, ownerId, "success", "USDC Withdrawn", `Withdrew ${Number(amount) / 1e7} unlocked USDC to wallet.`);
  return next;
}

export function hireUnits(
  world: GameWorld,
  ownerId: string,
  unitType: UnitType,
  quantity: number
): GameWorld {
  if (world.now >= world.roundEnd) throw new Error("Round has ended.");
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Quantity must be a positive whole number.");

  const next = cloneWorld(world);
  const ent = next.enterprises[ownerId];
  if (!ent || !ent.isPlayable || ent.settled) throw new Error("Syndicate not active.");

  accrueTurns(ent, next.now, next.roundEnd);
  const spec = UNIT_SPECS[unitType];
  const turnCost = spec.turnCost * quantity;
  if (ent.turns < turnCost) {
    throw new Error(`Not enough turns. Need ${turnCost}, have ${ent.turns}.`);
  }

  const usdcCost = next.hireUsdcCost * BigInt(quantity);
  if (ent.cash < usdcCost) {
    throw new Error("Insufficient USDC in vault to hire these units.");
  }

  ent.turns -= turnCost;
  ent.cash -= usdcCost;
  if (ent.lockedCash > ent.cash) ent.lockedCash = ent.cash;

  if (unitType === "hitman") ent.hitmen += quantity;
  else if (unitType === "thug") ent.thugs += quantity;
  else ent.bodyguards += quantity;

  const newPower = computePowerRating(ent);
  if (newPower > (ent.peakPower ?? 0)) {
    ent.peakPower = newPower;
  }

  routeSpendWithBotThiefSiphon(next, usdcCost);

  pushLog(
    next,
    ownerId,
    "info",
    `Hired ${quantity} ${quantity === 1 ? spec.label : spec.plural}`,
    `Spent ${turnCost} turns & ${(Number(usdcCost) / 1e7).toFixed(2)} USDC (3% city siphon active).`
  );
  return next;
}

/** Seconds until this enterprise may claim a bounty again (0 if available now). */
export function bountyCooldownRemaining(ent: Pick<Enterprise, "lastBountyClaimTs"> & Partial<Pick<Enterprise, "lastDefenseClaimTs">>, now: number, reward?: BountyReward): number {
  if (reward === "defense_boost") {
    const lastDef = typeof ent.lastDefenseClaimTs === "number" && Number.isFinite(ent.lastDefenseClaimTs) ? ent.lastDefenseClaimTs : 0;
    if (lastDef <= 0) return 0;
    return Math.max(0, lastDef + BOUNTY_COOLDOWN_SECS - now);
  }
  const last = typeof ent.lastBountyClaimTs === "number" && Number.isFinite(ent.lastBountyClaimTs) ? ent.lastBountyClaimTs : 0;
  if (last <= 0) return 0;
  return Math.max(0, last + BOUNTY_COOLDOWN_SECS - now);
}

/** +15% bounty perk multiplier, rounded down (matches apply_boost in src/combat.rs). */
export function applyBoost(power: number): number {
  return Math.floor((power * BOUNTY_BOOST_BPS) / 10_000);
}

/** Combat attack power including an active attack perk. Never used for Syndicate Rank. */
export function effectiveAttackPower(sent: UnitForce, attacker: Pick<Enterprise, "attackBoostUntil">, now: number): number {
  const base = computeAttackPower(sent);
  return now < (attacker.attackBoostUntil ?? 0) ? applyBoost(base) : base;
}

/** Defense power including an active defense perk (combat + revealed intel). Rank uses base defense. */
export function effectiveDefensePower(defender: Pick<Enterprise, "hitmen" | "thugs" | "bodyguards" | "defenseBoostUntil">, now: number): number {
  const base = computeDefensePower(defender);
  return now < (defender.defenseBoostUntil ?? 0) ? applyBoost(base) : base;
}

export function claimBounty(world: GameWorld, ownerId: string, reward: BountyReward): GameWorld {
  if (world.now >= world.roundEnd) throw new Error("Round has ended.");
  const next = cloneWorld(world);
  const ent = next.enterprises[ownerId];
  if (!ent || !ent.isPlayable || ent.settled) throw new Error("Syndicate not active.");

  // Turns/Attack share the daily-pick cooldown; Defense has its own (matches src/lib.rs).
  const cooldown = bountyCooldownRemaining(ent, next.now, reward);
  if (cooldown > 0) {
    throw new Error(`Bounty cooldown active. Next claim in ${formatCooldown(cooldown)}.`);
  }

  accrueTurns(ent, next.now, next.roundEnd);
  if (ent.turns < BOUNTY_COST_TURNS) {
    throw new Error(`Need ${BOUNTY_COST_TURNS} turns to run a bounty.`);
  }

  if (reward !== "bonus_turns" && reward !== "attack_boost" && reward !== "defense_boost") {
    throw new Error("Unknown bounty perk.");
  }

  const usdcCost = next.bountyUsdcCost;
  if (ent.cash < usdcCost) {
    throw new Error("Insufficient USDC for bounty mission fee.");
  }
  if (reward === "bonus_turns" && ent.pendingBonusTurns + BOUNTY_BONUS_TURNS > MAX_PENDING_BONUS_TURNS) {
    throw new Error("Bonus turn cap reached.");
  }

  // Deduct turn & USDC fee, route 3% siphon / 97% bountyPool (matches src/lib.rs).
  // Bounties pay perks only; nothing is ever paid out of the bounty pool.
  ent.turns -= BOUNTY_COST_TURNS;
  ent.cash -= usdcCost;
  if (ent.lockedCash > ent.cash) ent.lockedCash = ent.cash;
  routeSpendWithBotThiefSiphon(next, usdcCost);

  if (reward === "bonus_turns") {
    ent.pendingBonusTurns = Math.min(MAX_PENDING_BONUS_TURNS, ent.pendingBonusTurns + BOUNTY_BONUS_TURNS);
    pushLog(
      next,
      ownerId,
      "success",
      "Bounty Complete (+100 Turns)",
      "Queued +100 bonus turns for your next 10-minute cycle."
    );
  } else if (reward === "attack_boost") {
    ent.attackBoostUntil = next.now + BOUNTY_BOOST_DURATION_SECS;
    pushLog(next, ownerId, "gold", "Bounty Complete (+15% Attack)", "Your attacks hit 15% harder for the next 5 minutes.");
  } else if (reward === "defense_boost") {
    ent.defenseBoostUntil = next.now + BOUNTY_BOOST_DURATION_SECS;
    pushLog(next, ownerId, "gold", "Bounty Complete (+15% Defense)", "Your defenses are 15% stronger for the next 5 minutes.");
  }
  if (reward === "defense_boost") ent.lastDefenseClaimTs = next.now;
  else ent.lastBountyClaimTs = next.now;

  return next;
}

export function formatCooldown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function scoutEnterprise(
  world: GameWorld,
  buyerId: string,
  targetId: string,
  feeUsdc: bigint,
  forcedRollBps?: number
): { world: GameWorld; outcome: ScoutOutcome } {
  if (world.now >= world.roundEnd) throw new Error("Round has ended.");
  if (buyerId === targetId) throw new Error("You cannot scout your own syndicate.");

  const next = cloneWorld(world);
  const buyer = next.enterprises[buyerId];
  const target = next.enterprises[targetId];
  if (!buyer || !buyer.isPlayable || buyer.settled) throw new Error("Buyer syndicate not active.");
  if (!target || target.settled) throw new Error("Target syndicate not active.");
  const chanceBps = computeScoutChanceBps(feeUsdc, world.minScoutFee, computeRankTier(target));
  if (buyer.cash < feeUsdc) throw new Error("Insufficient USDC in vault for scout fee.");

  buyer.cash -= feeUsdc;
  if (buyer.lockedCash > buyer.cash) buyer.lockedCash = buyer.cash;

  const rollBps =
    forcedRollBps !== undefined
      ? forcedRollBps
      : computeScoutRollBps(next.now, next.scoutNonce, feeUsdc);
  next.scoutNonce += 1;

  const succeeded = rollBps < chanceBps;
  let intel: ScoutIntel | null = null;

  if (succeeded) {
    // Successful scout fee routes into bountyPool (exact conservation).
    next.bountyPool += feeUsdc;
    intel = {
      targetId,
      defensePower: effectiveDefensePower(target, next.now),
      cash: target.cash,
      revealedAt: next.now,
      source: "scout",
    };
    if (!next.intelByViewer[buyerId]) next.intelByViewer[buyerId] = {};
    next.intelByViewer[buyerId][targetId] = intel;

    pushLog(
      next,
      buyerId,
      "success",
      `Scout Infiltrated ${target.name}`,
      `Intel recovered: DEF ${intel.defensePower} · Vault $${(Number(intel.cash) / 1e7).toFixed(2)} USDC. Scout survived.`
    );
  } else {
    // Failure: scout killed, 100% of scout fee goes to target!
    target.cash += feeUsdc;
    pushLog(
      next,
      buyerId,
      "danger",
      `Scout Caught by ${target.name}`,
      `Scout eliminated. Your full $${(Number(feeUsdc) / 1e7).toFixed(2)} USDC fee was seized by ${target.name}.`
    );
    if (target.isPlayable) {
      pushLog(
        next,
        targetId,
        "gold",
        "Enemy Scout Captured",
        `Your guards caught an infiltrator and seized $${(Number(feeUsdc) / 1e7).toFixed(2)} USDC.`
      );
    }
  }

  return {
    world: next,
    outcome: { succeeded, chanceBps, rollBps, feePaid: feeUsdc, intel },
  };
}

export function attackEnterprise(
  world: GameWorld,
  attackerId: string,
  defenderId: string,
  method: AttackMethod,
  sent: UnitForce
): { world: GameWorld; outcome: AttackOutcome } {
  if (world.now >= world.roundEnd) throw new Error("Round has ended.");
  if (attackerId === defenderId) throw new Error("You cannot attack your own syndicate.");

  const next = cloneWorld(world);
  const attacker = next.enterprises[attackerId];
  const defender = next.enterprises[defenderId];
  if (!attacker || !attacker.isPlayable || attacker.settled) {
    throw new Error("Attacker syndicate not active.");
  }
  if (!defender || defender.settled) {
    throw new Error("Target syndicate not active.");
  }
  accrueTurns(attacker, next.now, next.roundEnd);
  if (attacker.turns < ATTACK_COST_TURNS) {
    throw new Error(`Not enough turns to launch a raid (requires ${ATTACK_COST_TURNS} turns).`);
  }

  const revengeKey = `${attackerId}:${defenderId}`;
  const pairKey = `${attackerId}:${defenderId}`;
  const revengeRights = next.revengeRights ?? (next.revengeRights = {});
  const pairCooldowns = next.pairCooldowns ?? (next.pairCooldowns = {});
  const isRevenge = (revengeRights[revengeKey] ?? 0) > next.now;

  if (!isRevenge) {
    if (isShieldActive(next.now, next.roundEnd, defender.protectionUntil)) {
      throw new Error(`${defender.name} is under 12-hour protection.`);
    }

    const defenderIsBotThiefForRank = defenderId === next.botThiefId;
    if (!canAttackByRank(attacker, defender, defenderIsBotThiefForRank)) {
      const atkTier = computeRankTier(attacker);
      const defTier = computeRankTier(defender);
      throw new Error(
        `Protected by Syndicate Rank: Tier ${atkTier} (${RANK_TIER_SPECS[atkTier].name}) cannot raid Tier ${defTier} (${RANK_TIER_SPECS[defTier].name}). You can raid within 1 tier below or punch up to any higher tier.`
      );
    }

    const cooldownUntil = pairCooldowns[pairKey] ?? 0;
    if (cooldownUntil > next.now) {
      const waitMin = Math.max(1, Math.ceil((cooldownUntil - next.now) / 60));
      throw new Error(`You must wait ${waitMin}m before raiding ${defender.name} again (1-hour cooldown).`);
    }
  }

  const totalSent = sent.hitmen + sent.thugs + sent.bodyguards;
  if (totalSent <= 0) throw new Error("Commit at least 1 unit to attack.");

  if (method === "drive_by" && (sent.hitmen > 0 || sent.bodyguards > 0 || sent.thugs === 0)) {
    throw new Error("Drive-by requires Thugs only.");
  }
  if (method === "hack" && (sent.hitmen > 0 || sent.thugs > 0 || sent.bodyguards === 0)) {
    throw new Error("Hack requires Bodyguards only.");
  }
  if (
    sent.hitmen > attacker.hitmen ||
    sent.thugs > attacker.thugs ||
    sent.bodyguards > attacker.bodyguards
  ) {
    throw new Error("You cannot send more units than you own.");
  }

  // Deduct 3 turns (v2 contract parity), consume Revenge if used, and record 1h cooldown.
  attacker.turns -= ATTACK_COST_TURNS;
  if (isRevenge) {
    delete revengeRights[revengeKey];
  }
  pairCooldowns[pairKey] = next.now + ATTACK_PAIR_COOLDOWN_SECS;

  const preAttackerPower = computePowerRating(attacker);
  const preDefenderPower = computePowerRating(defender);
  const committedPower = computeAttackPower(sent);

  // Attacking during own 12h protection forfeits protection immediately.
  let protectionForfeited = false;
  if (next.now < attacker.protectionUntil) {
    attacker.protectionUntil = next.now;
    protectionForfeited = true;
  }

  const spec = ATTACK_METHOD_SPECS[method];
  // Bounty perks: +15% attack / defense while active (rounded down, never stacked).
  const attackPower = effectiveAttackPower(sent, attacker, next.now);
  const defensePower = effectiveDefensePower(defender, next.now);
  const attackerWon = attackPower > defensePower;

  const cashStolen =
    attackerWon && defender.cash > 0n ? (defender.cash * spec.lootPct) / 100n : 0n;

  const attackerLosses: UnitForce = {
    hitmen: calcUnitLoss(sent.hitmen, spec.attackerLossPct),
    thugs: calcUnitLoss(sent.thugs, spec.attackerLossPct),
    bodyguards: calcUnitLoss(sent.bodyguards, spec.attackerLossPct),
  };
  const defenderLosses: UnitForce = {
    hitmen: calcUnitLoss(defender.hitmen, spec.defenderLossPct),
    thugs: calcUnitLoss(defender.thugs, spec.defenderLossPct),
    bodyguards: calcUnitLoss(defender.bodyguards, spec.defenderLossPct),
  };

  if (cashStolen > 0n) {
    defender.cash -= cashStolen;
    if (defender.lockedCash > defender.cash) defender.lockedCash = defender.cash;
    attacker.cash += cashStolen;
  }

  attacker.hitmen -= attackerLosses.hitmen;
  attacker.thugs -= attackerLosses.thugs;
  attacker.bodyguards -= attackerLosses.bodyguards;

  defender.hitmen -= defenderLosses.hitmen;
  defender.thugs -= defenderLosses.thugs;
  defender.bodyguards -= defenderLosses.bodyguards;

  // Bot Thief 0-unit wipeout jackpot payout!
  let jackpotPayout = 0n;
  const defenderIsBotThief = defenderId === next.botThiefId;
  if (defenderIsBotThief && totalUnits(defender) === 0 && defender.cash > 0n) {
    jackpotPayout = defender.cash;
    defender.cash = 0n;
    defender.lockedCash = 0n;
    attacker.cash += jackpotPayout;
  }

  if (attackerWon) {
    attacker.wins += 1;
    defender.losses += 1;
  } else {
    attacker.losses += 1;
    defender.wins += 1;
  }

  // v2 Strategy Score & 12h Revenge (human-vs-human raids only; Bot Thief earns 0 & grants no Revenge).
  let attackerPointsDelta = 0n;
  let defenderPointsDelta = 0n;
  let revengeGrantedUntil: number | undefined;
  if (!defenderIsBotThief && attackerId !== next.botThiefId) {
    if (attackerWon) {
      const winBonus = computePowerWeightedBonus(WIN_BONUS_BASE_POINTS, preDefenderPower, preAttackerPower, isRevenge);
      attacker.raidLootWon = (attacker.raidLootWon ?? 0n) + cashStolen;
      defender.raidLootLost = (defender.raidLootLost ?? 0n) + cashStolen;
      attacker.combatBonusWon = (attacker.combatBonusWon ?? 0n) + winBonus;
      defender.combatBonusLost = (defender.combatBonusLost ?? 0n) + winBonus;
      attackerPointsDelta = cashStolen + winBonus;
      defenderPointsDelta = -(cashStolen + winBonus);
    } else {
      const defBonus = computePowerWeightedBonus(DEFENSE_BONUS_BASE_POINTS, committedPower, preDefenderPower, false);
      defender.combatBonusWon = (defender.combatBonusWon ?? 0n) + defBonus;
      attacker.combatBonusLost = (attacker.combatBonusLost ?? 0n) + defBonus;
      attackerPointsDelta = -defBonus;
      defenderPointsDelta = defBonus;
    }
    if (!isRevenge) {
      revengeGrantedUntil = next.now + REVENGE_WINDOW_SECS;
      revengeRights[`${defenderId}:${attackerId}`] = revengeGrantedUntil;
    }
  }

  // Past Attacks battle log (public info only: names, public tiers, loot, casualties).
  next.attackHistory = appendAttackHistory(
    next.attackHistory,
    buildAttackHistoryEntry({
      world: next,
      attacker,
      defender,
      method,
      attackerWon,
      usdcLootedStroops: cashStolen + jackpotPayout,
      attackerLosses,
      defenderLosses,
      sequence: (next.attackHistory?.length ?? 0) + 1,
      attackerPointsDelta,
      defenderPointsDelta,
      revengeGrantedUntil,
      revengeUsed: isRevenge,
    })
  );

  // Fog-of-war: reveal post-combat defense & exact USDC ONLY if attacker won.
  let revealedDefensePower: number | null = null;
  let revealedDefenderCash: bigint | null = null;
  if (attackerWon) {
    revealedDefensePower = effectiveDefensePower(defender, next.now);
    revealedDefenderCash = defender.cash;
    if (!next.intelByViewer[attackerId]) next.intelByViewer[attackerId] = {};
    next.intelByViewer[attackerId][defenderId] = {
      targetId: defenderId,
      defensePower: revealedDefensePower,
      cash: revealedDefenderCash,
      revealedAt: next.now,
      source: "attack",
    };
  }

  if (jackpotPayout > 0n) {
    pushLog(
      next,
      attackerId,
      "gold",
      `BOT THIEF CRACKED! +$${(Number(jackpotPayout) / 1e7).toFixed(2)} JACKPOT`,
      `Wiped ${defender.name} to 0 units via ${spec.label}! Looted $${(Number(cashStolen) / 1e7).toFixed(2)} + $${(Number(jackpotPayout) / 1e7).toFixed(2)} bonus jackpot.`
    );
  } else if (attackerWon) {
    pushLog(
      next,
      attackerId,
      "success",
      `${spec.label} Won vs ${defender.name}`,
      `Stole $${(Number(cashStolen) / 1e7).toFixed(2)} USDC. Intel updated.${protectionForfeited ? " Your 12h shield dropped." : ""}`
    );
  } else {
    pushLog(
      next,
      attackerId,
      "danger",
      `${spec.label} Repelled by ${defender.name}`,
      `Defender held the line. Took casualties and gained no intel.${protectionForfeited ? " Your 12h shield dropped." : ""}`
    );
  }

  return {
    world: next,
    outcome: {
      attackerWon,
      attackPower,
      revealedDefensePower,
      revealedDefenderCash,
      cashStolen,
      jackpotPayout,
      attackerLosses,
      defenderLosses,
      protectionForfeited,
    },
  };
}

export function advanceTime(world: GameWorld, deltaSecs: number): GameWorld {
  if (deltaSecs <= 0) return world;
  const next = cloneWorld(world);
  next.now += deltaSecs;
  for (const id of next.enterpriseOrder) {
    const ent = next.enterprises[id];
    if (ent && ent.isPlayable && !ent.settled) {
      accrueTurns(ent, next.now, next.roundEnd);
    }
  }
  return next;
}

/**
 * Adds elapsed real time without discarding manual sandbox fast-forwards.
 * Legacy saves begin tracking when first loaded, preserving their existing game state.
 */
export function syncRealTime(world: GameWorld, realMs: number): GameWorld {
  if (!Number.isFinite(realMs)) return world;
  const anchor = world.wallClockSyncedAtMs;
  if (
    typeof anchor !== "number" ||
    !Number.isFinite(anchor) ||
    realMs < anchor
  ) {
    return { ...world, wallClockSyncedAtMs: realMs };
  }
  if (world.now >= world.roundEnd) return world;

  const elapsed = Math.floor((realMs - anchor) / 1000);
  if (elapsed <= 0) return world;
  const next = advanceTime(world, elapsed);
  next.wallClockSyncedAtMs = anchor + elapsed * 1000;
  return next;
}

export function settleProfile(world: GameWorld, ownerId: string): { world: GameWorld; payout: bigint } {
  if (world.now < world.roundEnd) {
    throw new Error("Round is still active. Wait until the 72-hour clock finishes to settle.");
  }
  const next = cloneWorld(world);
  const ent = next.enterprises[ownerId];
  if (!ent || ent.settled) throw new Error("Syndicate already settled.");

  const payout = ent.cash;
  ent.cash = 0n;
  ent.lockedCash = 0n;
  ent.settled = true;
  next.contractUsdcBalance -= payout;

  pushLog(
    next,
    ownerId,
    "gold",
    "Round Settled",
    `Settled final vault balance of $${(Number(payout) / 1e7).toFixed(2)} USDC to wallet.`
  );
  return { world: next, payout };
}

export function startNewRound(world: GameWorld): GameWorld {
  return createInitialWorld(world.now, { seedHistory: false });
}

/**
 * Produces the strict fog-of-war view for `viewerId`.
 * Never exposes hidden defense power, exact rival USDC, or Bot Thief identity.
 */
export function getFogOfWarView(world: GameWorld, viewerId: string = world.activeProfileId): FogOfWarView {
  const raw = world.enterprises[viewerId];
  if (!raw || !raw.isPlayable) {
    throw new Error("Invalid viewer profile.");
  }
  const myEnterprise: Enterprise = { ...raw };
  accrueTurns(myEnterprise, world.now, world.roundEnd);

  const effectiveNow = Math.min(world.now, world.roundEnd);
  const elapsedSinceCycle = Math.max(0, effectiveNow - myEnterprise.lastTurnTs);
  const myNextTurnInSecs =
    world.now >= world.roundEnd || myEnterprise.turns >= MAX_TURNS
      ? 0
      : Math.max(0, TURN_CYCLE_SECS - (elapsedSinceCycle % TURN_CYCLE_SECS));

  const viewerIntel = world.intelByViewer[viewerId] ?? {};
  const myPowerRating = computePowerRating(myEnterprise);
  const myEffectivePower = computeEffectivePower(myEnterprise);
  const myPeakPower = Math.max(myEnterprise.peakPower ?? 0, myPowerRating);
  const myRankTier = computeRankTier(myEnterprise);

  const directory = world.enterpriseOrder
    .map((id) => world.enterprises[id])
    .filter((ent): ent is Enterprise => Boolean(ent))
    .map((ent) => {
      const rankTier = computeRankTier(ent);
      const publicInfo: PublicEnterprise = {
        id: ent.id,
        name: ent.name,
        roundId: ent.roundId,
        protectionUntil: ent.protectionUntil,
        settled: ent.settled,
        wins: ent.wins,
        losses: ent.losses,
        rankTier,
        attackBoostUntil: ent.attackBoostUntil ?? 0,
        defenseBoostUntil: ent.defenseBoostUntil ?? 0,
      };
      const isSelf = ent.id === viewerId;
      const rawIntel = isSelf ? null : viewerIntel[ent.id] ?? null;
      const intel = rawIntel && world.now - rawIntel.revealedAt < SCOUT_INTEL_TTL_SECS ? { ...rawIntel } : null;
      const isBotThief = ent.id === world.botThiefId;
      const canRaidByRank = isSelf ? false : canAttackByRank(myEnterprise, ent, isBotThief);
      const rankStatus: "in_range" | "punching_up" | "protected" = !canRaidByRank
        ? "protected"
        : rankTier > myRankTier
        ? "punching_up"
        : "in_range";
      return {
        publicInfo,
        isSelf,
        protectionActive: isShieldActive(world.now, world.roundEnd, ent.protectionUntil),
        intel,
        canRaidByRank,
        rankStatus,
      };
    });

  const visibleLogs = world.logs.filter(
    (entry) => entry.viewerId === "global" || entry.viewerId === viewerId
  );

  const revengeExpiryByTarget: Record<string, number> = {};
  if (world.revengeRights) {
    const prefix = `${viewerId}:`;
    for (const [key, exp] of Object.entries(world.revengeRights)) {
      if (key.startsWith(prefix) && typeof exp === "number" && exp > world.now) {
        revengeExpiryByTarget[key.slice(prefix.length)] = exp;
      }
    }
  }

  return {
    roundId: world.roundId,
    roundStart: world.roundStart,
    roundEnd: world.roundEnd,
    now: world.now,
    bountyPool: world.bountyPool,
    botThiefStash: world.enterprises[world.botThiefId]?.cash ?? 0n,
    myEnterprise,
    myAttackPower: computeAttackPower(myEnterprise),
    myDefensePower: computeDefensePower(myEnterprise),
    myPowerRating,
    myEffectivePower,
    myPeakPower,
    myRankTier,
    myStrategyScore: computeStrategyScore(myEnterprise),
    revengeExpiryByTarget,
    myUnlockedCash: myEnterprise.cash - myEnterprise.lockedCash,
    myNextTurnInSecs,
    wallClockOffset:
      typeof world.wallClockSyncedAtMs === "number" && Number.isFinite(world.wallClockSyncedAtMs)
        ? world.now - world.wallClockSyncedAtMs / 1000
        : 0,
    myProtectionActive: isShieldActive(world.now, world.roundEnd, myEnterprise.protectionUntil),
    finalShieldsDown: isFinalShieldsDown(world.now, world.roundEnd),
    directory,
    visibleLogs,
    solvency: checkSolvency(world),
  };
}
