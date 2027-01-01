import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ONE_USDC, PROTECTION_DURATION_SECS } from "../src/engine/constants";
import {
  advanceTime, attackEnterprise, computeRankTier, createInitialWorld, createProfile,
  getFogOfWarView, switchProfile, syncRealTime, type GameWorld,
} from "../src/engine/gameEngine";
import { buildPresenceView } from "../src/engine/presence";
import { mergeRemotePresenceIntoView } from "../src/engine/liveSync";
import { TargetsPanel } from "../src/components/TargetsPanel";
import { FloatingHud } from "../src/components/FloatingHud";
import { HqPanel } from "../src/components/HqPanel";
import { LiveActivityPanel } from "../src/components/LiveActivityPanel";
import { DISCONNECTED_WALLET } from "../src/engine/wallet";

const nop = () => {};
const T0 = 1_700_000_000;
const C = "ent_crimson_cartel";
const H = "ent_harbor_syndicate";

function fixture() {
  let w = createInitialWorld(T0);
  const add = (name: string, thugs: number, peakPower = thugs * 10) => {
    w = createProfile(w, name, 100n * ONE_USDC);
    const id = w.activeProfileId;
    Object.assign(w.enterprises[id], { hitmen: 0, thugs, bodyguards: 0, peakPower });
    return id;
  };
  const low = add("Low Crew", 2);
  const oneBelow = add("One Below", 60);
  const higher = add("Higher Crew", 350);
  const peak = add("Peak Crew", 1, 3001);
  w = switchProfile(w, C);
  Object.assign(w.enterprises[C], { hitmen: 0, thugs: 150, bodyguards: 0, peakPower: 1500 });
  Object.assign(w.enterprises[H], { hitmen: 0, thugs: 150, bodyguards: 0, peakPower: 1500 });
  const bot = w.botThiefId;
  Object.assign(w.enterprises[bot], { hitmen: 0, thugs: 4, bodyguards: 0, peakPower: 40 });
  w.enterprises[low].protectionUntil = T0 + 3600;
  w.enterprises[oneBelow].protectionUntil = T0 + 7200;
  w.enterprises[higher].protectionUntil = T0;
  w.enterprises[peak].protectionUntil = T0 + 10800;
  w.enterprises[H].protectionUntil = T0;
  w.enterprises[bot].protectionUntil = T0 + 14400;
  return { w, low, oneBelow, higher, peak, bot };
}

const noop = vi.fn();
function targets(w: GameWorld, viewer = w.activeProfileId) {
  return renderToStaticMarkup(React.createElement(TargetsPanel, {
    view: getFogOfWarView(w, viewer), onScout: nop, onAttack: nop,
  }));
}
function row(html: string, marker: string, tag: "div" | "li" = "div") {
  const parts = html.split(tag === "div" ? '<div class="target-row' : '<li class="presence-row');
  const found = parts.slice(1).find((p) => p.includes(marker));
  expect(found, marker).toBeDefined();
  return found!.split(tag === "div" ? "</div></div>" : "</li>")[0];
}
function own(w: GameWorld, viewer = w.activeProfileId) {
  const view = getFogOfWarView(w, viewer);
  const common = { view, wallet: DISCONNECTED_WALLET, onOpenWallet: noop };
  const hud = renderToStaticMarkup(React.createElement(FloatingHud, {
    ...common, profileCount: 2, onOpenProfiles: nop, onOpenDemoDrawer: nop,
    onGoHome: nop, onlineCount: 1, onOpenLive: nop,
  }));
  const hq = renderToStaticMarkup(React.createElement(HqPanel, {
    ...common, nextMoveDismissed: true, onDismissNextMove: nop, onDeposit: nop,
    onWithdraw: nop, onLock: nop, onNavigate: nop,
  }));
  return { hud, hq };
}
const state = (w: GameWorld, id: string, viewer = w.activeProfileId) => {
  const d = getFogOfWarView(w, viewer).directory.find((e) => e.publicInfo.id === id)!;
  return [d.publicInfo.rankTier, d.rankStatus, d.protectionActive];
};

describe("per-enterprise protection and rank correctness", () => {
  it("computes and renders each rival's own shield and viewer-relative rank", () => {
    const { w, low, oneBelow, higher, peak, bot } = fixture();
    expect(state(w, low)).toEqual([1, "protected", true]);
    expect(state(w, oneBelow)).toEqual([3, "in_range", true]);
    expect(state(w, H)).toEqual([4, "in_range", false]);
    expect(state(w, higher)).toEqual([5, "punching_up", false]);
    expect(state(w, peak)).toEqual([4, "in_range", true]); // floor(3001 / 2) = 1500
    expect(state(w, bot)).toEqual([1, "in_range", true]);

    const html = targets(w);
    expect(row(html, "Low Crew")).toContain("Protected by Rank");
    expect(row(html, "Low Crew")).toContain("1h 00m");
    expect(row(html, "One Below")).toContain("2h 00m");
    expect(row(html, "One Below")).toContain("In Range");
    expect(row(html, "Higher Crew")).toContain("Punching Up");
    expect(row(html, "Higher Crew")).not.toMatch(/\d+h \d+m/);
    expect(row(html, "Peak Crew")).toContain("3h 00m");
    expect(row(html, "Harbor Syndicate")).not.toMatch(/\d+h \d+m/);
    const velvet = w.enterprises[bot].name;
    expect(row(html, velvet)).toContain("In Range");
    expect(row(html, velvet)).toContain("4h 00m");

    const active = html.slice(html.indexOf("Target: "));
    expect(active.startsWith("Target: " + velvet)).toBe(true);
    expect(active).toContain("Target Protected (12h Shield Active)");

    expect(state(w, C, low)).toEqual([4, "punching_up", true]);
    expect(state(w, peak, higher)).toEqual([4, "in_range", true]);
    expect(state(w, oneBelow, higher)).toEqual([3, "protected", true]);

    w.enterpriseOrder = [low, ...w.enterpriseOrder.filter((id) => id !== low)];
    const lowActive = targets(w).slice(targets(w).indexOf("Target: "));
    expect(lowActive.startsWith("Target: Low Crew")).toBe(true);
    expect(lowActive).toContain("rank-protected-banner");
  });

  it("expires each shield at its exact deadline and updates the owner's HUD and HQ", () => {
    const { w, low, oneBelow } = fixture();
    let next = syncRealTime(w, T0 * 1000);
    expect(own(next).hud).toContain("Shield 12h 00m");
    expect(own(next).hq).toContain("12h Shield Active");

    next = syncRealTime(next, (T0 + 3599) * 1000);
    expect(state(next, low)[2]).toBe(true);
    next = syncRealTime(next, (T0 + 3600) * 1000);
    expect(state(next, low)[2]).toBe(false);
    expect(state(next, oneBelow)[2]).toBe(true);
    expect(row(targets(next), "One Below")).toContain("1h 00m");

    next = advanceTime(next, PROTECTION_DURATION_SECS - 3600);
    expect(own(next).hud).toContain("Exposed");
    expect(own(next).hq).toContain("Shield Dropped");
    expect(getFogOfWarView(next).directory.every((d) => !d.protectionActive)).toBe(true);
    expect(getFogOfWarView(next, H).myProtectionActive).toBe(false);
  });

  it("drops only the attacker's shield after a valid attack, including against the Bot Thief", () => {
    const { w, low, bot, oneBelow } = fixture();
    const force = { hitmen: 0, thugs: 5, bodyguards: 0 };
    expect(() => attackEnterprise(w, C, bot, "drive_by", force)).toThrow(/12-hour protection/);
    expect(() => attackEnterprise(w, C, H, "drive_by", { hitmen: 0, thugs: 0, bodyguards: 0 })).toThrow();
    w.enterprises[low].protectionUntil = T0;
    expect(() => attackEnterprise(w, C, low, "drive_by", force)).toThrow(/Protected by Syndicate Rank/);
    expect(getFogOfWarView(w).myProtectionActive).toBe(true);

    w.enterprises[bot].protectionUntil = T0;
    const result = attackEnterprise(w, C, bot, "drive_by", force);
    expect(result.outcome.protectionForfeited).toBe(true);
    expect(own(result.world).hud).toContain("Exposed");
    expect(own(result.world).hq).toContain("Shield Dropped");
    expect(state(result.world, C, H)[2]).toBe(false);
    expect(state(result.world, oneBelow)[2]).toBe(true);
    expect(result.world.enterprises[C].protectionUntil).toBe(T0);
    // One casualty drops current power to 1490; the floor remains half of 1500.
    expect(computeRankTier(result.world.enterprises[C])).toBe(3);
    const depleted = { ...result.world.enterprises[C], thugs: 0 };
    expect(computeRankTier(depleted)).toBe(3);
    expect(computeRankTier({ ...depleted, peakPower: 3000 })).toBe(4);

    const view = getFogOfWarView(result.world);
    const presence = mergeRemotePresenceIntoView(
      buildPresenceView(result.world, { [H]: T0 * 1000 }, T0 * 1000),
      [{ player_id: H, enterprise_name: "Wrong Remote Name", rank_tier: 1, network_mode: "sandbox", last_seen_at: new Date(T0 * 1000).toISOString() }],
      T0 * 1000,
      C
    );
    expect(presence.entries.find((p) => p.id === H)).toMatchObject({ name: "Harbor Syndicate", rankTier: 4 });
    expect(presence.entries.find((p) => p.id === C)).toMatchObject({ isSelf: true, rankTier: 3 });
    const html = renderToStaticMarkup(React.createElement(LiveActivityPanel, {
      view, history: result.world.attackHistory ?? [], presence,
    }));
    expect(row(html, "<span>Crimson Cartel</span>", "li")).toContain("You");
    const latest = result.world.attackHistory![0];
    expect(latest).toMatchObject({ attackerId: C, defenderId: bot, attackerTier: 3, defenderTier: 1 });
    expect(html).toContain("Crimson Cartel");
    expect(html).toContain("You " + (result.outcome.attackerWon ? "Won" : "Lost"));
  });
});
