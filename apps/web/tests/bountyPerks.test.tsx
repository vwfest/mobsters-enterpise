import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import {
  BOUNTY_COOLDOWN_SECS,
  DEFAULT_BOUNTY_USDC_COST,
  PROTECTION_DURATION_SECS,
} from "../src/engine/constants";
import {
  advanceTime,
  applyBoost,
  attackEnterprise,
  bountyCooldownRemaining,
  checkSolvency,
  claimBounty,
  computeRankTier,
  createInitialWorld,
  getFogOfWarView,
  hireUnits,
} from "../src/engine/gameEngine";
import { loadWorld, saveWorld, STORAGE_KEY } from "../src/engine/storage";
import { BountiesPanel } from "../src/components/BountiesPanel";
import { pushToastItem, type ToastItem } from "../src/components/FloatingToasts";

const crimson = "ent_crimson_cartel";
const harbor = "ent_harbor_syndicate";

class Mem {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
}

describe("daily bounty perks", () => {
  it("uses the 0.50 USDC fee and never pays USDC out of the pool", () => {
    expect(DEFAULT_BOUNTY_USDC_COST).toBe(5_000_000n);
    let w = createInitialWorld(1_000_000);
    const cash = w.enterprises[crimson].cash;
    const pool = w.bountyPool;
    w = claimBounty(w, crimson, "defense_boost");
    expect(w.enterprises[crimson].cash).toBe(cash - 5_000_000n);
    expect(w.bountyPool).toBe(pool + 5_000_000n - 150_000n);
    expect(checkSolvency(w).exactMatch).toBe(true);
  });

  it("blocks a second claim within 24h across perk types, allows it at exactly +24h", () => {
    let w = createInitialWorld(1_000_000);
    w = claimBounty(w, crimson, "bonus_turns");
    // Defense has its own cooldown: claimable the same day.
    w = claimBounty(w, crimson, "defense_boost");
    expect(() => claimBounty(w, crimson, "defense_boost")).toThrow(/cooldown/);
    w = advanceTime(w, BOUNTY_COOLDOWN_SECS - 1);
    expect(bountyCooldownRemaining(w.enterprises[crimson], w.now)).toBe(1);
    expect(() => claimBounty(w, crimson, "attack_boost")).toThrow(/cooldown/);
    w = advanceTime(w, 1);
    expect(bountyCooldownRemaining(w.enterprises[crimson], w.now)).toBe(0);
    w = claimBounty(w, crimson, "attack_boost");
    // Other profiles have their own cooldown.
    w = claimBounty(w, harbor, "bonus_turns");
  });

  it("loads older saves without the new fields, defaults them to 0, keeps solvency", () => {
    const store = new Mem();
    const w = createInitialWorld(1_000_000);
    saveWorld(w, store);
    const raw = JSON.parse(store.getItem(STORAGE_KEY)!.replace(/"lastBountyClaimTs":0,?/g, ""));
    for (const e of Object.values(raw.enterprises) as Record<string, unknown>[]) {
      delete e.lastBountyClaimTs;
      delete e.attackBoostUntil;
      delete e.defenseBoostUntil;
    }
    raw.bountyUsdcCost = "__bi:2000000";
    store.setItem(STORAGE_KEY, JSON.stringify(raw));
    const loaded = loadWorld(store);
    expect(loaded.roundId).toBe(1);
    expect(loaded.enterprises[crimson].lastBountyClaimTs).toBe(0);
    expect(loaded.enterprises[crimson].attackBoostUntil).toBe(0);
    expect(loaded.enterprises[crimson].defenseBoostUntil).toBe(0);
    expect(loaded.bountyUsdcCost).toBe(5_000_000n);
    expect(checkSolvency(loaded).exactMatch).toBe(true);
    const after = claimBounty(loaded, crimson, "bonus_turns");
    expect(after.enterprises[crimson].lastBountyClaimTs).toBe(after.now);
  });

  it("applies boosts with floor rounding, only inside the window, without changing rank", () => {
    expect(applyBoost(1)).toBe(1);
    expect(applyBoost(7)).toBe(8);
    expect(applyBoost(50)).toBe(57);
    let w = createInitialWorld(1_000_000);
    w = advanceTime(w, PROTECTION_DURATION_SECS + 10);
    w = hireUnits(w, crimson, "thug", 10);
    w = hireUnits(w, harbor, "thug", 11);
    const rankBefore = computeRankTier(w.enterprises[crimson]);
    const peakBefore = w.enterprises[crimson].peakPower;
    w = claimBounty(w, crimson, "attack_boost");
    expect(computeRankTier(w.enterprises[crimson])).toBe(rankBefore);
    expect(w.enterprises[crimson].peakPower).toBe(peakBefore);
    const view = getFogOfWarView(w, harbor);
    expect(JSON.stringify(view.directory.find((d) => d.publicInfo.id === crimson)?.publicInfo)).not.toMatch(/cash/);
    const sent = { hitmen: 0, thugs: 10, bodyguards: 0 };
    const r1 = attackEnterprise(w, crimson, harbor, "drive_by", sent);
    expect(r1.outcome.attackPower).toBe(57);
    // Same raid without the perk would be base 50.
    const plain = { ...w, enterprises: { ...w.enterprises, [crimson]: { ...w.enterprises[crimson], attackBoostUntil: 0 } } };
    expect(attackEnterprise(plain, crimson, harbor, "drive_by", sent).outcome.attackPower).toBe(50);
    // Boost expires exactly at +24h.
    const later = advanceTime(w, BOUNTY_COOLDOWN_SECS);
    expect(attackEnterprise(later, crimson, harbor, "drive_by", { hitmen: 0, thugs: 5, bodyguards: 0 }).outcome.attackPower).toBe(25);
  });

  it("renders the cooldown countdown and disables perk buttons", () => {
    let w = createInitialWorld(1_000_000);
    w = claimBounty(w, crimson, "bonus_turns");
    w = advanceTime(w, 48 * 60);
    const html = renderToStaticMarkup(React.createElement(BountiesPanel, { view: getFogOfWarView(w), onClaimBounty: () => {} }));
    expect(html).toContain("Daily pick: next in 23h 12m");
    expect(html).toContain("2 turns + $0.50");
    expect(html).toContain("+15% Attack");
    expect(html).toContain("+15% Defense");
    expect(html).not.toContain("Real USDC Payout");
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2);
    expect(html).toContain("Defense available now");
  });

  it("collapses identical consecutive toasts and caps visible toasts at 2", () => {
    const mk = (id: string, title: string): ToastItem => ({ id, kind: "success", title, detail: "d" });
    let list: ToastItem[] = [];
    for (let i = 0; i < 3; i++) list = pushToastItem(list, mk(String(i), "Bounty Claimed"));
    expect(list.length).toBe(1);
    expect(list[0].count).toBe(3);
    list = pushToastItem(list, mk("x", "Crew Recruited"));
    list = pushToastItem(list, mk("y", "Deposit Complete"));
    expect(list.length).toBe(2);
    list = pushToastItem(list, mk("z", "Bounty Claimed"));
    expect(list[0].count).toBe(1);
    expect(list.length).toBe(2);
  });
});
