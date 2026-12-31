// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chainHireView, type ChainHireState } from "../src/engine/maxHire";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";

const START = 1_800_000_000;

function chain(over: Partial<ChainHireState> = {}): ChainHireState {
  return {
    turns: 1013, pendingBonusTurns: 0, lastTurnTs: START, ledgerTime: START,
    roundId: 1, roundEnd: START + 3 * 86400, roundStart: START,
    cash: "4990000000", lockedCash: "0", hireUsdcCost: "1000000",
    settled: false, hitmen: 1, thugs: 8, bodyguards: 1,
    wins: 0, losses: 0, protectionUntil: START + 17 * 3600,
    peakPower: 104, attackBoostUntil: 0, defenseBoostUntil: 0,
    bountyPool: "576630000", botThiefStash: "2370000", name: "Crimson Cartel",
    ...over,
  };
}

function rand(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x;
  };
}

describe("live HQ uses chain state, not the practice engine", () => {
  it("matches fixed chain values for random local practice states", () => {
    const next = rand(20261230);
    const fixed = chain();
    for (let i = 0; i < 40; i++) {
      const world = createInitialWorld(START + (next() % 10_000));
      const me = world.enterprises[world.activeProfileId];
      me.turns = next() % 1500;
      me.cash = BigInt(next() % 9_000_000_000);
      me.lockedCash = 0n;
      me.wins = next() % 20;
      me.losses = next() % 20;
      me.hitmen = next() % 6;
      me.thugs = next() % 12;
      me.bodyguards = next() % 6;
      me.protectionUntil = START + (next() % 80_000);
      world.bountyPool = BigInt(next() % 1_000_000_000);
      const view = getFogOfWarView(world);
      const live = chainHireView(view, fixed, 0);
      expect(live.myEnterprise.turns).toBe(1013);
      expect(live.myEnterprise.cash).toBe(4_990_000_000n);
      expect(live.myEnterprise.lockedCash).toBe(0n);
      expect(live.myEnterprise.wins).toBe(0);
      expect(live.myEnterprise.losses).toBe(0);
      expect(live.myDefensePower).toBe(8 * 5 + 1 * 2 + 1 * 10);
      expect(live.bountyPool).toBe(576_630_000n);
      expect(live.botThiefStash).toBe(2_370_000n);
      expect(live.roundEnd).toBe(fixed.roundEnd);
      expect(live.myEnterprise.protectionUntil).toBe(fixed.protectionUntil);
      expect(live.visibleLogs).toEqual([]);
      expect(live.myEnterprise.wins + live.myEnterprise.losses).toBe(0);
      expect(live.directory.some((d) => !d.isSelf && d.intel)).toBe(false);
    }
  });

  it("does not fall back to local numbers when chain state is missing", () => {
    const world = createInitialWorld(START);
    const me = world.enterprises[world.activeProfileId];
    me.turns = 10;
    me.cash = 1_740_000_000n;
    me.wins = 4;
    const live = chainHireView(getFogOfWarView(world), null);
    expect(live.myEnterprise.turns).toBe(0);
    expect(live.myEnterprise.cash).toBe(0n);
    expect(live.myEnterprise.wins).toBe(0);
    expect(live.visibleLogs).toEqual([]);
  });

  it("derives the raid checklist from chain wins and losses", () => {
    const view = getFogOfWarView(createInitialWorld(START));
    const fresh = chainHireView(view, chain({ wins: 0, losses: 0 }));
    expect(fresh.myEnterprise.wins + fresh.myEnterprise.losses).toBe(0);
    const raided = chainHireView(view, chain({ wins: 2, losses: 1 }));
    expect(raided.myEnterprise.wins + raided.myEnterprise.losses).toBe(3);
    const crew = chainHireView(view, chain({ thugs: 8, hitmen: 1, bodyguards: 1 }));
    expect(crew.myEnterprise.thugs + crew.myEnterprise.hitmen + crew.myEnterprise.bodyguards).toBeGreaterThan(0);
  });


  it("keeps the live feed empty and skips the practice tick in live mode", () => {
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(app).toContain("history={chainHire.enabled ? liveHistory : mergedAttackHistory}");
    expect(app).toContain("if (liveDisplayRef.current) return;");
    expect(app).toContain("if (livePlay) return collectLiveRaidAlerts(liveFeed);");
    expect(app).toContain("walletLive");
  });
});
