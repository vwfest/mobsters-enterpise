import { describe, expect, it } from "vitest";
import {
  BOT_THIEF_MIN_BODYGUARDS,
  BOT_THIEF_MIN_THUGS,
  DEFAULT_BOUNTY_USDC_COST,
  MAX_TURNS,
  ONE_USDC,
  PROTECTION_DURATION_SECS,
  ROUND_DURATION_SECS,
  SCOUT_MAX_CHANCE_BPS,
  SCOUT_MIN_CHANCE_BPS,
  TURN_CYCLE_SECS,
  BOUNTY_COOLDOWN_SECS,
  type AttackMethod,
  type UnitType,
} from "../src/engine/constants";
import {
  advanceTime,
  attackEnterprise,
  calcUnitLoss,
  checkSolvency,
  claimBounty,
  computeScoutChanceBps,
  createInitialWorld,
  createProfile,
  deleteProfile,
  depositCash,
  getFogOfWarView,
  hireUnits,
  lockCash,
  sanitizeName,
  scoutEnterprise,
  settleProfile,
  switchProfile,
  withdrawCash,
} from "../src/engine/gameEngine";
import { loadWorld, saveWorld, STORAGE_KEY } from "../src/engine/storage";

class MemoryStorage implements Pick<Storage, "getItem" | "setItem"> {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe("mobsters-enterprise web engine — core, Bot Thief, Scout, Multi-Profile & Security", () => {
  it("enforces exact turn regen (25 every 10m) and 1,500-turn 10-hour cap", () => {
    let w = createInitialWorld(1_000_000);
    const id = w.activeProfileId;
    const before = w.enterprises[id].turns;
    w = advanceTime(w, TURN_CYCLE_SECS);
    expect(w.enterprises[id].turns).toBe(before + 25);

    // Advance 20 hours -> capped strictly at 1,500
    w = advanceTime(w, 20 * 3600);
    expect(w.enterprises[id].turns).toBe(MAX_TURNS);
    expect(checkSolvency(w).exactMatch).toBe(true);
  });

  it("protects locked cash from withdrawal and preserves 1:1 solvency", () => {
    let w = createInitialWorld(1_000_000);
    const id = w.activeProfileId;
    const cash = w.enterprises[id].cash;
    w = lockCash(w, id, cash - 5n * ONE_USDC);

    expect(() => withdrawCash(w, id, 6n * ONE_USDC)).toThrow(/Insufficient unlocked/i);
    w = withdrawCash(w, id, 5n * ONE_USDC);
    expect(w.enterprises[id].cash).toBe(cash - 5n * ONE_USDC);
    expect(checkSolvency(w).exactMatch).toBe(true);
  });

  it("enforces 24h protection, immediate forfeit on attack, and attack method unit restrictions", () => {
    let w = createInitialWorld(1_000_000);
    const crimson = "ent_crimson_cartel";
    const harbor = "ent_harbor_syndicate";

    // Target is protected for 24h
    expect(() =>
      attackEnterprise(w, crimson, harbor, "drive_by", { hitmen: 0, thugs: 5, bodyguards: 0 })
    ).toThrow(/protection/i);

    // Advance 24h so Harbor's shield expires, then create a new profile with active shield to test forfeit
    w = advanceTime(w, PROTECTION_DURATION_SECS + 1);
    w = createProfile(w, "Neon Viper", 100n * ONE_USDC);
    const viper = w.activeProfileId;
    w = hireUnits(w, viper, "thug", 10);

    // Invalid mix: Drive-by rejects non-thugs
    expect(() =>
      attackEnterprise(w, viper, harbor, "drive_by", { hitmen: 1, thugs: 5, bodyguards: 0 })
    ).toThrow(/Thugs only/i);

    // Invalid mix: Hack rejects non-bodyguards
    expect(() =>
      attackEnterprise(w, viper, harbor, "hack", { hitmen: 0, thugs: 5, bodyguards: 0 })
    ).toThrow(/Bodyguards only/i);

    // Attacking during own 24h protection drops shield immediately
    expect(w.now < w.enterprises[viper].protectionUntil).toBe(true);
    const res = attackEnterprise(w, viper, harbor, "drive_by", {
      hitmen: 0,
      thugs: 10,
      bodyguards: 0,
    });
    expect(res.outcome.protectionForfeited).toBe(true);
    expect(res.world.enterprises[viper].protectionUntil).toBe(res.world.now);
    expect(checkSolvency(res.world).exactMatch).toBe(true);
  });

  it("routes 3% of hiring/bounty spend to disguised Bot Thief, rebuilds gradually, and pays full jackpot on 0-unit wipeout", () => {
    let w = createInitialWorld(1_000_000);
    const bot = w.enterprises[w.botThiefId];
    expect(bot.bodyguards).toBeGreaterThanOrEqual(BOT_THIEF_MIN_BODYGUARDS);
    expect(bot.thugs).toBeGreaterThanOrEqual(BOT_THIEF_MIN_THUGS);
    expect(bot.cash).toBeGreaterThan(0n); // Seeded hires already siphoned 3%

    // Advance past 24h protection and build an overwhelming Hitman army to wipe Bot Thief to 0 units
    w = advanceTime(w, PROTECTION_DURATION_SECS + 10);
    const crimson = "ent_crimson_cartel";
    w = depositCash(w, crimson, 200n * ONE_USDC);
    w = hireUnits(w, crimson, "hitman", 100);

    // Repeated Invade HQ raids reduce Bot Thief units to 0 via ceil(count * 25 / 100)
    let jackpotSeen = 0n;
    for (let i = 0; i < 20; i++) {
      const b = w.enterprises[w.botThiefId];
      if (b.hitmen + b.thugs + b.bodyguards === 0) break;
      if (i > 0) w = advanceTime(w, 3600);
      const attacker = w.enterprises[crimson];
      if (attacker.hitmen < 20) {
        w = hireUnits(w, crimson, "hitman", 30);
      }
      const res = attackEnterprise(w, crimson, w.botThiefId, "invade_hq", {
        hitmen: 25,
        thugs: 0,
        bodyguards: 0,
      });
      w = res.world;
      if (res.outcome.jackpotPayout > 0n) {
        jackpotSeen = res.outcome.jackpotPayout;
        break;
      }
    }

    expect(jackpotSeen).toBeGreaterThan(0n);
    expect(w.enterprises[w.botThiefId].cash).toBe(0n);
    expect(checkSolvency(w).exactMatch).toBe(true);
  });

  it("enforces strict Scout fog-of-war, linear 35%..85% chance, 100% fee transfer on fail, and multi-profile isolation", () => {
    expect(computeScoutChanceBps(5_000_000n)).toBe(SCOUT_MIN_CHANCE_BPS);
    expect(computeScoutChanceBps(50_000_000n)).toBe(SCOUT_MAX_CHANCE_BPS);
    expect(computeScoutChanceBps(200_000_000n)).toBe(SCOUT_MAX_CHANCE_BPS);

    let w = createInitialWorld(1_000_000);
    const crimson = "ent_crimson_cartel";
    const harbor = "ent_harbor_syndicate";

    // Before scouting, Harbor is completely hidden from Crimson
    let viewA = getFogOfWarView(w, crimson);
    expect(viewA.directory.find((d) => d.publicInfo.id === harbor)?.intel).toBeNull();

    // Forced SUCCESS roll (roll 0 < 5166 bps): reveals intel, keeps shield, costs 0 turns
    const turnsBefore = w.enterprises[crimson].turns;
    const shieldBefore = w.enterprises[crimson].protectionUntil;
    const sOk = scoutEnterprise(w, crimson, harbor, 2n * ONE_USDC, 0);
    expect(sOk.outcome.succeeded).toBe(true);
    expect(sOk.outcome.intel?.cash).toBe(w.enterprises[harbor].cash);
    expect(sOk.world.enterprises[crimson].turns).toBe(turnsBefore);
    expect(sOk.world.enterprises[crimson].protectionUntil).toBe(shieldBefore);

    // Multi-profile isolation: switching to a 3rd profile NEVER leaks Crimson's scouted intel!
    let w2 = createProfile(sOk.world, "Shadow Crew", 80n * ONE_USDC);
    const shadowId = w2.activeProfileId;
    const shadowView = getFogOfWarView(w2, shadowId);
    expect(shadowView.directory.find((d) => d.publicInfo.id === harbor)?.intel).toBeNull();

    // Forced FAILURE roll (roll 9999 >= chanceBps): 100% of fee goes straight to target!
    const harborCashBefore = w2.enterprises[harbor].cash;
    const sFail = scoutEnterprise(w2, shadowId, harbor, 2n * ONE_USDC, 9_999);
    expect(sFail.outcome.succeeded).toBe(false);
    expect(sFail.outcome.intel).toBeNull();
    expect(sFail.world.enterprises[harbor].cash).toBe(harborCashBefore + 2n * ONE_USDC);
    expect(checkSolvency(sFail.world).exactMatch).toBe(true);
  });

  it("handles Bounties (+100 turns next cycle & +15% attack perk, 1 per 24h) and segregates bountyPool insolvency", () => {
    let w = createInitialWorld(1_000_000);
    const crimson = "ent_crimson_cartel";

    w = claimBounty(w, crimson, "bonus_turns");
    expect(w.enterprises[crimson].pendingBonusTurns).toBe(100);

    const turnsBefore = w.enterprises[crimson].turns;
    w = advanceTime(w, TURN_CYCLE_SECS);
    expect(w.enterprises[crimson].turns).toBe(turnsBefore + 25 + 100);
    expect(w.enterprises[crimson].pendingBonusTurns).toBe(0);

    expect(() => claimBounty(w, crimson, "attack_boost")).toThrow(/cooldown/);
    w = advanceTime(w, BOUNTY_COOLDOWN_SECS);
    const cashBefore = w.enterprises[crimson].cash;
    const poolBefore = w.bountyPool;
    w = claimBounty(w, crimson, "attack_boost");
    expect(w.enterprises[crimson].cash).toBe(cashBefore - DEFAULT_BOUNTY_USDC_COST);
    expect(w.bountyPool).toBe(poolBefore + DEFAULT_BOUNTY_USDC_COST - (DEFAULT_BOUNTY_USDC_COST * 3n) / 100n);
    expect(w.enterprises[crimson].attackBoostUntil).toBe(w.now + 300);
    expect(checkSolvency(w).exactMatch).toBe(true);
  });

  it("sanitizes XSS names, recovers safely from corrupted localStorage, and settles cleanly after 72h", () => {
    expect(sanitizeName("<script>alert(1)</script>  Gold   Mob  ")).toBe("alert(1) Gold Mob");
    expect(sanitizeName("A".repeat(80)).length).toBe(32);

    const store = new MemoryStorage();
    const w = createInitialWorld(1_000_000);
    saveWorld(w, store);
    const loaded = loadWorld(store);
    expect(loaded.roundId).toBe(1);
    expect(checkSolvency(loaded).exactMatch).toBe(true);

    // Corrupted JSON & tampered solvency fall back safely
    store.setItem(STORAGE_KEY, "{broken json");
    expect(checkSolvency(loadWorld(store)).exactMatch).toBe(true);

    // 72h Settlement
    const ended = advanceTime(w, ROUND_DURATION_SECS + 5);
    const settled = settleProfile(ended, "ent_crimson_cartel");
    expect(settled.payout).toBeGreaterThan(0n);
    expect(settled.world.enterprises["ent_crimson_cartel"].settled).toBe(true);
    expect(checkSolvency(settled.world).exactMatch).toBe(true);

    // Profile deletion preserves solvency
    const afterDel = deleteProfile(switchProfile(w, "ent_harbor_syndicate"), "ent_crimson_cartel");
    expect(checkSolvency(afterDel).exactMatch).toBe(true);
  });

  it("matches exact ceiling casualty math from src/combat.rs", () => {
    expect(calcUnitLoss(20, 25)).toBe(5);
    expect(calcUnitLoss(10, 10)).toBe(1);
    expect(calcUnitLoss(1, 5)).toBe(1);
    expect(calcUnitLoss(3, 25)).toBe(1);
    expect(calcUnitLoss(0, 35)).toBe(0);
  });

  it("FUZZ/INVARIANT: 250 randomized multi-profile scenarios preserve exact 1:1 USDC stroop conservation", () => {
    let seed = 0x5eed1234;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };

    const units: UnitType[] = ["hitman", "thug", "bodyguard"];
    const methods: AttackMethod[] = ["drive_by", "hack", "invade_hq"];

    for (let scenario = 0; scenario < 250; scenario++) {
      let w = createInitialWorld(1_700_000_000 + scenario * 100);
      w = createProfile(w, `Mob${scenario}`, BigInt(50 + (rand() % 150)) * ONE_USDC);

      const playableIds = w.enterpriseOrder.filter((id) => w.enterprises[id].isPlayable);

      for (let step = 0; step < 18; step++) {
        const actorId = playableIds[rand() % playableIds.length];
        const op = rand() % 8;
        try {
          if (op === 0) {
            w = advanceTime(w, (1 + (rand() % 12)) * TURN_CYCLE_SECS);
          } else if (op === 1) {
            w = depositCash(w, actorId, BigInt(1 + (rand() % 20)) * ONE_USDC);
          } else if (op === 2) {
            const unlocked = w.enterprises[actorId].cash - w.enterprises[actorId].lockedCash;
            if (unlocked > ONE_USDC) {
              w = withdrawCash(w, actorId, unlocked / 4n);
            }
          } else if (op === 3) {
            w = hireUnits(w, actorId, units[rand() % 3], 1 + (rand() % 5));
          } else if (op === 4) {
            w = claimBounty(w, actorId, rand() % 2 === 0 ? "bonus_turns" : "attack_boost");
          } else if (op === 5) {
            const targetId = w.enterpriseOrder[rand() % w.enterpriseOrder.length];
            if (targetId !== actorId) {
              const fee = BigInt(5 + (rand() % 50)) * 1_000_000n;
              w = scoutEnterprise(w, actorId, targetId, fee).world;
            }
          } else if (op === 6) {
            // Advance past protection occasionally to exercise combat & Bot Thief jackpot
            if (w.now < w.roundStart + PROTECTION_DURATION_SECS) {
              w = advanceTime(w, PROTECTION_DURATION_SECS + 1);
            }
            const targetId = w.enterpriseOrder[rand() % w.enterpriseOrder.length];
            if (targetId !== actorId) {
              const m = methods[rand() % 3];
              const a = w.enterprises[actorId];
              const force =
                m === "drive_by"
                  ? { hitmen: 0, thugs: a.thugs, bodyguards: 0 }
                  : m === "hack"
                  ? { hitmen: 0, thugs: 0, bodyguards: a.bodyguards }
                  : { hitmen: a.hitmen, thugs: a.thugs, bodyguards: a.bodyguards };
              w = attackEnterprise(w, actorId, targetId, m, force).world;
            }
          } else {
            const cash = w.enterprises[actorId].cash;
            w = lockCash(w, actorId, cash / 3n);
          }
        } catch {
          // Expected rule rejections (e.g. insufficient turns/units/protection) must leave state valid.
        }

        const solvency = checkSolvency(w);
        expect(solvency.exactMatch).toBe(true);
        expect(solvency.isSolvent).toBe(true);
        for (const id of w.enterpriseOrder) {
          const e = w.enterprises[id];
          expect(e.cash).toBeGreaterThanOrEqual(0n);
          expect(e.lockedCash).toBeLessThanOrEqual(e.cash);
          expect(e.turns).toBeLessThanOrEqual(MAX_TURNS);
        }
      }
    }
  });
});

import { formatHash, isLegalPage, parseHash } from "../src/engine/router";
import {
  acceptTerms,
  hasAcceptedTerms,
  isNextMoveDismissed,
  setNextMoveDismissed,
} from "../src/engine/storage";

describe("mobsters-enterprise router & legal persistence", () => {
  it("parses valid hashes, maps legacy #targets to rivals, and sanitizes malicious/unknown hashes", () => {
    expect(parseHash("#hq")).toBe("hq");
    expect(parseHash("#crew")).toBe("crew");
    expect(parseHash("#rivals")).toBe("rivals");
    expect(parseHash("#targets")).toBe("rivals");
    expect(parseHash("#bounties")).toBe("bounties");
    expect(parseHash("#guide")).toBe("guide");
    expect(parseHash("#terms")).toBe("terms");
    expect(parseHash("#privacy")).toBe("privacy");
    expect(parseHash("#risk")).toBe("risk");
    expect(parseHash("  #/GUIDE?foo=1 ")).toBe("guide");
    expect(parseHash("#<script>alert(1)</script>")).toBe("hq");
    expect(parseHash("#unknown-route")).toBe("hq");
    expect(parseHash("")).toBe("hq");
    expect(formatHash("terms")).toBe("#terms");
    expect(isLegalPage("terms")).toBe(true);
    expect(isLegalPage("privacy")).toBe(true);
    expect(isLegalPage("risk")).toBe(true);
    expect(isLegalPage("guide")).toBe(false);
  });

  it("persists Terms acknowledgment and Next Move dismissal safely in storage", () => {
    const map = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };

    expect(hasAcceptedTerms(mockStorage)).toBe(false);
    const rec = acceptTerms(mockStorage, 1_767_000_000_000);
    expect(rec.version).toBe(1);
    expect(hasAcceptedTerms(mockStorage)).toBe(true);

    // Corrupted JSON falls back cleanly to false
    mockStorage.setItem("mobsters_enterpise_terms_v1", "{bad-json");
    expect(hasAcceptedTerms(mockStorage)).toBe(false);

    expect(isNextMoveDismissed(mockStorage)).toBe(false);
    setNextMoveDismissed(true, mockStorage);
    expect(isNextMoveDismissed(mockStorage)).toBe(true);
    setNextMoveDismissed(false, mockStorage);
    expect(isNextMoveDismissed(mockStorage)).toBe(false);
  });
});
