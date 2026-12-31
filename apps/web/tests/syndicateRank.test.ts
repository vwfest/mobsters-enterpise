import { describe, expect, it } from "vitest";
import {
  ONE_USDC,
  PROTECTION_DURATION_SECS,
} from "../src/engine/constants";
import {
  advanceTime,
  attackEnterprise,
  canAttackByRank,
  checkSolvency,
  computeEffectivePower,
  computePowerRating,
  computeRankTier,
  createInitialWorld,
  createProfile,
  depositCash,
  getFogOfWarView,
  hireUnits,
  rankTierFromPower,
  scoutEnterprise,
} from "../src/engine/gameEngine";
import { loadWorld, STORAGE_KEY } from "../src/engine/storage";

describe("Syndicate Rank fair-play system (100% parity with Soroban contract)", () => {
  it("maps exact power tier boundaries (199/200, 599/600, 1499/1500, 3499/3500)", () => {
    expect(rankTierFromPower(0)).toBe(1);
    expect(rankTierFromPower(199)).toBe(1);
    expect(rankTierFromPower(200)).toBe(2);
    expect(rankTierFromPower(599)).toBe(2);
    expect(rankTierFromPower(600)).toBe(3);
    expect(rankTierFromPower(1_499)).toBe(3);
    expect(rankTierFromPower(1_500)).toBe(4);
    expect(rankTierFromPower(3_499)).toBe(4);
    expect(rankTierFromPower(3_500)).toBe(5);
    expect(rankTierFromPower(99_999)).toBe(5);
  });

  it("blocks downward raids beyond ±1 tier, allows ±1 tier & punching UP, and keeps scouting unrestricted", () => {
    let world = createInitialWorld(1_700_000_000);
    const donId = "ent_crimson_cartel";
    const runnerId = "ent_harbor_syndicate";

    // Create a Tier 4 Underboss rival too
    world = createProfile(world, "Underboss Crew", 500n * ONE_USDC);
    const underbossId = world.activeProfileId;

    // Fund Don generously and expire 24h protection + accrue turns to cap (1500)
    world = depositCash(world, donId, 1_000n * ONE_USDC);
    world = advanceTime(world, PROTECTION_DURATION_SECS + 10 * 3600);

    // Don hires 350 Thugs (+ existing 5 Hitmen, 5 Thugs = 110) -> 3,610 power (Tier 5 Don)
    world = hireUnits(world, donId, "thug", 350);
    // Underboss hires 150 Thugs -> 1,500 power (Tier 4 Underboss)
    world = hireUnits(world, underbossId, "thug", 150);
    // Runner stays at starting crew (6 Bodyguards + 4 Thugs = 112 power -> Tier 1 Street Runner)

    expect(computeRankTier(world.enterprises[donId])).toBe(5);
    expect(computeRankTier(world.enterprises[underbossId])).toBe(4);
    expect(computeRankTier(world.enterprises[runnerId])).toBe(1);

    // Fog-of-war view shows exact rankStatus tags
    const donView = getFogOfWarView(world, donId);
    const runnerDir = donView.directory.find((d) => d.publicInfo.id === runnerId)!;
    const ubDir = donView.directory.find((d) => d.publicInfo.id === underbossId)!;
    expect(runnerDir.publicInfo.rankTier).toBe(1);
    expect(runnerDir.canRaidByRank).toBe(false);
    expect(runnerDir.rankStatus).toBe("protected");
    expect(ubDir.publicInfo.rankTier).toBe(4);
    expect(ubDir.canRaidByRank).toBe(true);
    expect(ubDir.rankStatus).toBe("in_range");

    // Tier 5 Don CANNOT raid Tier 1 Runner
    expect(() =>
      attackEnterprise(world, donId, runnerId, "drive_by", { hitmen: 0, thugs: 10, bodyguards: 0 })
    ).toThrow(/Protected by Syndicate Rank/i);

    // Tier 5 Don CAN still scout Tier 1 Runner
    const scouted = scoutEnterprise(world, donId, runnerId, 2n * ONE_USDC);
    expect(scouted.outcome.feePaid).toBe(2n * ONE_USDC);

    // Tier 5 Don CAN raid Tier 4 Underboss (±1 tier)
    const vsUb = attackEnterprise(world, donId, underbossId, "drive_by", {
      hitmen: 0,
      thugs: 200,
      bodyguards: 0,
    });
    expect(vsUb.outcome.attackerWon).toBe(true);

    // Punching UP: Tier 1 Runner CAN raid Tier 5 Don
    const runnerView = getFogOfWarView(world, runnerId);
    const donDirFromRunner = runnerView.directory.find((d) => d.publicInfo.id === donId)!;
    expect(donDirFromRunner.canRaidByRank).toBe(true);
    expect(donDirFromRunner.rankStatus).toBe("punching_up");

    const punchUp = attackEnterprise(world, runnerId, donId, "drive_by", {
      hitmen: 0,
      thugs: 4,
      bodyguards: 0,
    });
    expect(punchUp.outcome.attackerWon).toBe(false); // Lost combat normally, NOT blocked by rank
    expect(checkSolvency(punchUp.world).exactMatch).toBe(true);
  });

  it("enforces anti-smurfing peakPower floor so whales cannot drop into Tier 1 to farm beginners", () => {
    let world = createInitialWorld(1_700_000_000);
    const whaleId = "ent_crimson_cartel";
    const newbieId = "ent_harbor_syndicate";

    world = createProfile(world, "Fortress Wall", 1_000n * ONE_USDC);
    const wallId = world.activeProfileId;

    world = depositCash(world, whaleId, 1_000n * ONE_USDC);
    world = advanceTime(world, PROTECTION_DURATION_SECS + 10 * 3600);

    // Whale climbs to Tier 5 (>3,500 power); Wall builds huge Tier 5 defense
    world = hireUnits(world, whaleId, "thug", 350);
    world = hireUnits(world, wallId, "bodyguard", 400);
    expect(computeRankTier(world.enterprises[whaleId])).toBe(5);

    const peak = world.enterprises[whaleId].peakPower;
    expect(peak).toBeGreaterThanOrEqual(3_500);

    // Whale suicide-invades Wall repeatedly to shed units below 200 current power
    for (let i = 0; i < 9; i++) {
      if (i > 0) world = advanceTime(world, 3600);
      const w = world.enterprises[whaleId];
      if (computePowerRating(w) < 200) break;
      const res = attackEnterprise(world, whaleId, wallId, "invade_hq", {
        hitmen: w.hitmen,
        thugs: w.thugs,
        bodyguards: w.bodyguards,
      });
      world = res.world;
    }

    const wAfter = world.enterprises[whaleId];
    expect(computePowerRating(wAfter)).toBeLessThan(200);
    expect(computeEffectivePower(wAfter)).toBe(Math.floor(peak / 2));
    // Still floored at Tier 4 (Underboss) — cannot farm Tier 1 newbie!
    expect(computeRankTier(wAfter)).toBe(4);
    expect(canAttackByRank(wAfter, world.enterprises[newbieId], false)).toBe(false);
    expect(() =>
      attackEnterprise(world, whaleId, newbieId, "invade_hq", {
        hitmen: wAfter.hitmen,
        thugs: wAfter.thugs,
        bodyguards: wAfter.bodyguards,
      })
    ).toThrow(/Protected by Syndicate Rank/i);
  });

  it("keeps the disguised Bot Thief huntable by all tiers with a normal public rankTier badge", () => {
    let world = createInitialWorld(1_700_000_000);
    const donId = "ent_crimson_cartel";
    world = depositCash(world, donId, 1_000n * ONE_USDC);
    world = advanceTime(world, PROTECTION_DURATION_SECS + 10 * 3600);
    world = hireUnits(world, donId, "thug", 350);

    expect(computeRankTier(world.enterprises[donId])).toBe(5);
    const bot = world.enterprises[world.botThiefId];
    expect(computeRankTier(bot)).toBe(1);

    const view = getFogOfWarView(world, donId);
    const botDir = view.directory.find((d) => d.publicInfo.id === world.botThiefId)!;
    expect(botDir.publicInfo.rankTier).toBe(1);
    expect(botDir.canRaidByRank).toBe(true);
    expect(botDir.rankStatus).toBe("in_range");

    const raid = attackEnterprise(world, donId, world.botThiefId, "drive_by", {
      hitmen: 0,
      thugs: 100,
      bodyguards: 0,
    });
    expect(raid.outcome.attackerWon).toBe(true);
    expect(checkSolvency(raid.world).exactMatch).toBe(true);
  });

  it("migrates legacy localStorage saves lacking peakPower cleanly", () => {
    const world = createInitialWorld(1_700_000_000);
    // Strip peakPower from serialized JSON to simulate pre-rank save
    const raw = JSON.stringify(world, (k, v) => {
      if (k === "peakPower") return undefined;
      return typeof v === "bigint" ? `__bi:${v.toString()}` : v;
    });
    const fakeStore = {
      getItem: (key: string) => (key === STORAGE_KEY ? raw : null),
    };
    const loaded = loadWorld(fakeStore);
    for (const ent of Object.values(loaded.enterprises)) {
      expect(typeof ent.peakPower).toBe("number");
      expect(ent.peakPower).toBe(computePowerRating(ent));
    }
  });
});
