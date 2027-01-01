import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { attacksFromEvents } from "../api/_lib/attackFeed";
import { parseLiveFeed } from "../src/engine/liveFeed";
import { liveHistoryForPlayer } from "../src/engine/raidAlerts";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";
import { buildPresenceView } from "../src/engine/presence";
import { LiveActivityPanel } from "../src/components/LiveActivityPanel";

// Real Testnet raids between MOBENT and Stonedstallone on Jan 1, 2027 (PT).
const events = JSON.parse(readFileSync(new URL("./fixtures/live-attack-losses.json", import.meta.url), "utf8")) as {
  id: string; ledgerClosedAt: string; topic: string[]; value: string; txHash: string;
}[];
const MOBENT = "GAJ7YF7FTIH7IE546PUI2BLU654AL7CQWLEHLSODC6J3MUJJOUW3RPJT";
const STONED = "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG";
const names = new Map([[MOBENT, "MOBENT"], [STONED, "Stonedstallone"]]);
const current = { roundId: 1, tiers: new Map([[MOBENT, 4], [STONED, 5]]) };

function history(ev: unknown = events, tiers: typeof current | null = current, viewer = STONED) {
  const rows = attacksFromEvents(ev, names, viewer, tiers);
  return liveHistoryForPlayer(parseLiveFeed(JSON.parse(JSON.stringify(rows))));
}
function render(h: ReturnType<typeof history>) {
  const t = Date.parse("2027-01-01T09:27:00Z") / 1000;
  const w = createInitialWorld(t);
  const view = getFogOfWarView(w);
  return h.map((e) => {
    const me = e.outgoing ? e.attackerId : e.defenderId;
    return renderToStaticMarkup(React.createElement(LiveActivityPanel, {
      view: { ...view, myEnterprise: { ...view.myEnterprise, id: me } },
      history: [e],
      presence: buildPresenceView(w, {}, t * 1000, w.activeProfileId, { demoSimulation: false }),
      relativeNow: t,
    }));
  }).map((html) => html.slice(html.indexOf('data-testid="battle-log"'))).join("");
}

describe("live Past Attacks tiers and losses from real events", () => {
  it("reads the actual losses of both successful Invade HQ raids", () => {
    const h = history();
    const first = h.find((e) => e.timestamp === Date.parse("2027-01-01T08:25:08Z") / 1000)!;
    const second = h.find((e) => e.timestamp === Date.parse("2027-01-01T09:25:58Z") / 1000)!;
    expect(first.method).toBe("invade");
    expect(first.usdcLootedStroops).toBe(104_700_000n);
    expect(first.attackerLosses).toEqual({ hitmen: 2, thugs: 334, bodyguards: 2 });
    expect(first.defenderLosses).toEqual({ hitmen: 57, thugs: 5, bodyguards: 0 });
    expect(second.method).toBe("invade");
    expect(second.usdcLootedStroops).toBe(88_995_000n);
    expect(second.attackerLosses).toEqual({ hitmen: 145, thugs: 217, bodyguards: 45 });
    expect(second.defenderLosses).toEqual({ hitmen: 43, thugs: 4, bodyguards: 0 });
    expect(h.every((e) => !e.attackerLossesUnknown && !e.defenderLossesUnknown)).toBe(true);
  });

  it("reads the losses of a repelled raid for the defending viewer", () => {
    const h = history(events, current, STONED);
    const drive = h.find((e) => e.method === "driveby")!;
    expect(drive.incoming).toBe(true);
    expect(drive.attackerLosses).toEqual({ hitmen: 0, thugs: 2, bodyguards: 0 });
    expect(drive.defenderLosses).toEqual({ hitmen: 1, thugs: 51, bodyguards: 1 });
    expect(drive.attackerTier).toBe(4);
    expect(drive.defenderTier).toBe(5);
  });

  it("renders public tiers and losses without exposing addresses", () => {
    const h = history();
    for (const e of h.filter((x) => x.outgoing)) {
      expect(e.attackerTier).toBe(5);
      expect(e.defenderTier).toBe(4);
    }
    expect(JSON.stringify(attacksFromEvents(events, names, STONED, current))).not.toMatch(/G[A-Z2-7]{55}/);
    const html = render(h);
    expect(html).toContain('class="rank-badge t5">T5</span>');
    expect(html).toContain('class="rank-badge t4">T4</span>');
    expect(html).not.toContain('class="rank-badge t1"');
    expect(html).toContain("Attacker losses: 2 Hitmen, 334 Thugs, 2 Bodyguards");
    expect(html).toContain("Defender losses: 57 Hitmen, 5 Thugs");
    expect(html).toContain("Attacker losses: 145 Hitmen, 217 Thugs, 45 Bodyguards");
    expect(html).toContain("Attacker lost: 338");
    expect(html).toContain("Defender lost: 62");
    expect(html).not.toContain("Attacker losses: None");
  });

  it("hides unknown tiers, including tiers from another round", () => {
    const partial = history(events, { roundId: 1, tiers: new Map([[STONED, 5]]) });
    for (const e of partial) {
      expect(e.attackerTierUnknown === true).toBe(e.attackerName === "MOBENT");
      expect(e.defenderTierUnknown === true).toBe(e.defenderName === "MOBENT");
    }
    for (const h of [history(events, null), history(events, { roundId: 2, tiers: current.tiers })]) {
      expect(h).toHaveLength(3);
      expect(h.every((e) => e.attackerTierUnknown && e.defenderTierUnknown)).toBe(true);
      expect(render(h)).not.toContain("rank-badge");
    }
  });

  it("keeps the raid but marks missing or invalid tiers and losses as unknown", () => {
    const rows = attacksFromEvents(events, names, STONED, current);
    for (const bad of [undefined, null, 0, 6, -1, 1.5, "5", {}, []]) {
      const h = parseLiveFeed(rows.map((r) => ({ ...r, attackerTier: bad, defenderTier: bad })));
      expect(h).toHaveLength(3);
      expect(h.every((e) => e.attackerTierUnknown && e.defenderTierUnknown)).toBe(true);
    }
    for (const bad of [undefined, null, [], "0", {}, { hitmen: -1, thugs: 0, bodyguards: 0 }, { hitmen: "1", thugs: 0, bodyguards: 0 }]) {
      const h = liveHistoryForPlayer(parseLiveFeed(rows.map((r) => ({ ...r, attackerLosses: bad }))));
      expect(h).toHaveLength(3);
      expect(h.every((e) => e.attackerLossesUnknown && !e.defenderLossesUnknown)).toBe(true);
      const html = render(h);
      expect(html).toContain("Attacker losses: Unavailable");
      expect(html).toContain("Attacker lost: Unavailable");
    }
  });

  it("preserves genuine zero losses", () => {
    const rows = attacksFromEvents(events, names, STONED, current);
    const zero = { hitmen: 0, thugs: 0, bodyguards: 0 };
    const h = liveHistoryForPlayer(parseLiveFeed(rows.map((r) => ({ ...r, attackerLosses: zero }))));
    expect(h.every((e) => !e.attackerLossesUnknown)).toBe(true);
    expect(render(h)).toContain("Attacker losses: None");
  });
});
