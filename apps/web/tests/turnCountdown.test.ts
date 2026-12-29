import { describe, expect, it } from "vitest";
import { MAX_TURNS, ROUND_DURATION_SECS, TURN_CYCLE_SECS, TURNS_PER_CYCLE } from "../src/engine/constants";
import {
  accrueTurns,
  advanceTime,
  checkSolvency,
  computeTurnCountdown,
  createInitialWorld,
  getFogOfWarView,
  startNewRound,
  syncRealTime,
} from "../src/engine/gameEngine";
import { loadWorld, saveWorld } from "../src/engine/storage";

const START = 1_800_000_000;
const END = START + ROUND_DURATION_SECS;

function ent(turns = 0, pendingBonusTurns = 0) {
  return { turns, pendingBonusTurns, lastTurnTs: START };
}

describe("computeTurnCountdown", () => {
  it("forecasts a full 10 hours from zero turns", () => {
    expect(computeTurnCountdown(ent(0), START, END)).toEqual({
      isMaxed: false,
      roundEnded: false,
      secsToNextCycle: 600,
      secsToMaxTurns: 36_000,
      maxOutTimestamp: START + 36_000,
    });
  });

  it("counts the remaining seconds mid-cycle", () => {
    const c = computeTurnCountdown(ent(10), START + 123, END);
    expect(c.secsToNextCycle).toBe(477);
    expect(c.secsToMaxTurns).toBe(477 + 59 * 600);
    expect(c.maxOutTimestamp).toBe(START + 123 + c.secsToMaxTurns);
  });

  it("applies pending bonus turns only to the next cycle", () => {
    const c = computeTurnCountdown(ent(1470, 6), START + 100, END);
    expect(c.secsToMaxTurns).toBe(500);
    const multi = computeTurnCountdown(ent(1420, 6), START + 100, END);
    // 1420 + 31 = 1451 -> 1476 -> 1500
    expect(multi.secsToMaxTurns).toBe(500 + 1200);
    expect(computeTurnCountdown(ent(100, 3000), START, END).secsToMaxTurns).toBe(600);
  });

  it("handles exact cap boundaries one cycle and one turn away", () => {
    expect(computeTurnCountdown(ent(1475), START + 599, END).secsToMaxTurns).toBe(1);
    expect(computeTurnCountdown(ent(1499), START, END).secsToMaxTurns).toBe(600);
    expect(computeTurnCountdown(ent(1474), START, END).secsToMaxTurns).toBe(1200);
  });

  it("stops counting when turns are maxed", () => {
    for (const turns of [MAX_TURNS, MAX_TURNS + 10]) {
      expect(computeTurnCountdown(ent(turns, 3), START + 5, END)).toEqual({
        isMaxed: true,
        roundEnded: false,
        secsToNextCycle: 0,
        secsToMaxTurns: 0,
        maxOutTimestamp: START + 5,
      });
    }
  });

  it("stops counting at and after the end of the round", () => {
    for (const now of [END, END + 1000]) {
      expect(computeTurnCountdown(ent(10, 3), now, END)).toEqual({
        isMaxed: false,
        roundEnded: true,
        secsToNextCycle: 0,
        secsToMaxTurns: 0,
        maxOutTimestamp: now,
      });
    }
  });

  it("matches actual accrual across 300 randomized states", () => {
    let seed = 12345;
    const rand = (n: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % n;
    };
    for (let i = 0; i < 300; i++) {
      const w = createInitialWorld(START);
      const e = { ...w.enterprises[w.activeProfileId] };
      e.turns = rand(MAX_TURNS);
      e.pendingBonusTurns = rand(60);
      const now = START + rand(TURN_CYCLE_SECS);
      const c = computeTurnCountdown(e, now, END);

      const before = { ...e };
      accrueTurns(before, c.maxOutTimestamp - 1, END);
      expect(before.turns).toBeLessThan(MAX_TURNS);

      const at = { ...e };
      accrueTurns(at, c.maxOutTimestamp, END);
      expect(at.turns).toBe(MAX_TURNS);

      const firstBefore = { ...e };
      accrueTurns(firstBefore, now + c.secsToNextCycle - 1, END);
      expect(firstBefore.turns).toBe(e.turns);
      accrueTurns(firstBefore, now + c.secsToNextCycle, END);
      expect(firstBefore.turns).toBe(
        Math.min(MAX_TURNS, e.turns + TURNS_PER_CYCLE + e.pendingBonusTurns)
      );
    }
  });
});

describe("syncRealTime", () => {
  const MS = START * 1000;

  it("accrues turns automatically across real 10-minute boundaries", () => {
    const w = syncRealTime(createInitialWorld(START), MS);
    const id = w.activeProfileId;
    const initial = w.enterprises[id].turns;
    const mid = syncRealTime(w, MS + 599_000);
    expect(mid.enterprises[id].turns).toBe(initial);
    expect(getFogOfWarView(mid).myNextTurnInSecs).toBe(1);
    const next = syncRealTime(mid, MS + 600_000);
    expect(next.enterprises[id].turns).toBe(initial + 25);
    expect(next.enterprises[w.enterpriseOrder.find((x) => x !== id && w.enterprises[x].isPlayable)!].turns)
      .toBe(w.enterprises[w.enterpriseOrder.find((x) => x !== id && w.enterprises[x].isPlayable)!].turns + 25);
    expect(getFogOfWarView(next).myNextTurnInSecs).toBe(600);
    expect(checkSolvency(next).exactMatch).toBe(true);
  });

  it("preserves fast-forwards and does not double-count time", () => {
    let w = syncRealTime(createInitialWorld(START), MS);
    const id = w.activeProfileId;
    const initial = w.enterprises[id].turns;
    w = syncRealTime(w, MS + 2500);
    w = advanceTime(w, 3600);
    w = syncRealTime(w, MS + 2500);
    w = syncRealTime(w, MS + 5000);
    expect(w.now).toBe(START + 3605);
    expect(w.enterprises[id].turns).toBe(initial + 150);
    expect(getFogOfWarView(w).wallClockOffset).toBe(3600);
  });

  it("retains fractional milliseconds and survives reloads including offline time", () => {
    let w = syncRealTime(createInitialWorld(START), MS + 900);
    w = syncRealTime(w, MS + 1400);
    expect(w.now).toBe(START);
    w = syncRealTime(w, MS + 1900);
    expect(w.now).toBe(START + 1);
    w = advanceTime(w, 600);

    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v); },
    };
    saveWorld(w, storage);
    const loaded = syncRealTime(loadWorld(storage), MS + 1200_000 + 1900);
    expect(loaded.now).toBe(START + 1 + 600 + 1200);
  });

  it("does not move backwards when the device clock moves backwards", () => {
    let w = syncRealTime(createInitialWorld(START), MS);
    w = syncRealTime(w, MS - 10_000);
    expect(w.now).toBe(START);
    w = syncRealTime(w, MS - 9000);
    expect(w.now).toBe(START + 1);
  });

  it("anchors legacy and reset worlds without unexpected jumps", () => {
    const legacy = createInitialWorld(START);
    const w = syncRealTime(legacy, MS + 86_400_000);
    expect(w.now).toBe(START);
    expect(syncRealTime(w, MS + 86_401_000).now).toBe(START + 1);
    const corrupt = { ...legacy, wallClockSyncedAtMs: "bad" as unknown as number };
    expect(syncRealTime(corrupt, MS).now).toBe(START);
  });

  it("stops accrual at round end and supports a new real-time round", () => {
    let w = syncRealTime(createInitialWorld(START), MS);
    w = advanceTime(w, ROUND_DURATION_SECS - 100);
    w = syncRealTime(w, MS + 200_000);
    expect(w.now).toBeGreaterThanOrEqual(END);
    const id = w.activeProfileId;
    expect(w.enterprises[id].turns).toBe(MAX_TURNS);
    expect(syncRealTime(w, MS + 500_000)).toBe(w);

    let next = syncRealTime(startNewRound(w), MS + 600_000);
    const start = next.now;
    next = syncRealTime(next, MS + 601_000);
    expect(next.now).toBe(start + 1);
  });
});
