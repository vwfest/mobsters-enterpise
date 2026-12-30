import { describe, expect, it } from "vitest";
import {
  attackEnterprise,
  createInitialWorld,
  createProfile,
  getFogOfWarView,
  isFinalShieldsDown,
  FINAL_SHIELDS_DOWN_SECS,
} from "../src/engine/gameEngine";

const U = 10_000_000n;

function setup() {
  const w = createInitialWorld(1_800_000_000);
  const ids = w.enterpriseOrder.filter((id) => w.enterprises[id].isPlayable);
  return { w, a: ids[0], b: ids[1] };
}

describe("final 24h: shields are down", () => {
  it("window boundaries: closed 1s before roundEnd-24h, open exactly at roundEnd-24h, closed at round end", () => {
    const end = 2_000_000_000;
    const start = end - FINAL_SHIELDS_DOWN_SECS;
    expect(isFinalShieldsDown(start - 1, end)).toBe(false);
    expect(isFinalShieldsDown(start, end)).toBe(true);
    expect(isFinalShieldsDown(end - 1, end)).toBe(true);
    expect(isFinalShieldsDown(end, end)).toBe(false);
    expect(isFinalShieldsDown(NaN, end)).toBe(false);
  });

  it("a shielded rival is protected 1s before the window and raidable exactly at its start", () => {
    const { w, a, b } = setup();
    const start = w.roundEnd - FINAL_SHIELDS_DOWN_SECS;
    w.enterprises[a].thugs = 5;
    // b joined at 30h, so its shield lasts until 54h, past the 48h window start.
    w.enterprises[b].protectionUntil = w.roundStart + 54 * 3600;
    w.now = start - 1;
    expect(() => attackEnterprise(w, a, b, "drive_by", { hitmen: 0, thugs: 2, bodyguards: 0 })).toThrow(/24-hour protection/);
    const view = getFogOfWarView(w, a);
    expect(view.finalShieldsDown).toBe(false);
    expect(view.directory.find((d) => d.publicInfo.id === b)?.protectionActive).toBe(true);

    w.now = start;
    const v2 = getFogOfWarView(w, a);
    expect(v2.finalShieldsDown).toBe(true);
    expect(v2.myProtectionActive).toBe(false);
    expect(v2.directory.every((d) => !d.protectionActive)).toBe(true);
    const res = attackEnterprise(w, a, b, "drive_by", { hitmen: 0, thugs: 2, bodyguards: 0 });
    expect(res.outcome).toBeTruthy();
  });

  it("profiles created inside the final 24h get no shield; earlier ones keep it", () => {
    const { w } = setup();
    const start = w.roundEnd - FINAL_SHIELDS_DOWN_SECS;
    w.now = start - 1;
    const early = createProfile(w, "Early Bird", 50n * U);
    const earlyId = early.enterpriseOrder[early.enterpriseOrder.length - 1];
    expect(early.enterprises[earlyId].protectionUntil).toBe(start - 1 + FINAL_SHIELDS_DOWN_SECS);
    early.now = start;
    const late = createProfile(early, "Late Arrival", 50n * U);
    const lateId = late.enterpriseOrder[late.enterpriseOrder.length - 1];
    expect(late.enterprises[lateId].protectionUntil).toBe(start);
  });

  it("Syndicate Rank protection still blocks raids in the final 24h", () => {
    const { w, a, b } = setup();
    w.now = w.roundEnd - 3600;
    w.enterprises[a].thugs = 400; // Tier 5
    w.enterprises[a].peakPower = 4000;
    expect(() => attackEnterprise(w, a, b, "drive_by", { hitmen: 0, thugs: 2, bodyguards: 0 })).toThrow(/Syndicate Rank/);
  });

  it("FUZZ: random times agree with the contract rule (blocked iff shield active and not in final 24h)", () => {
    let seed = 42;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 300; i++) {
      const { w, a, b } = setup();
      w.enterprises[a].thugs = 5;
      const offset = Math.floor(rnd() * 72 * 3600);
      w.now = w.roundStart + offset;
      if (rnd() < 0.3) w.enterprises[b].protectionUntil = w.now;
      const shieldActive = w.now < w.enterprises[b].protectionUntil;
      const inWindow = w.now >= w.roundEnd - FINAL_SHIELDS_DOWN_SECS;
      let blocked = false;
      try {
        attackEnterprise(w, a, b, "drive_by", { hitmen: 0, thugs: 2, bodyguards: 0 });
      } catch (e) {
        blocked = /24-hour protection/.test(String((e as Error).message));
      }
      expect(blocked).toBe(shieldActive && !inWindow);
      const view = getFogOfWarView(w, a);
      expect(view.directory.find((d) => d.publicInfo.id === b)?.protectionActive).toBe(shieldActive && !inWindow);
    }
  });
});
