import { describe, expect, it } from "vitest";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { createInitialWorld, type GameWorld } from "../src/engine/gameEngine";
import { collectLiveRaidAlerts, collectRaidAlerts, liveHistoryForPlayer } from "../src/engine/raidAlerts";
import { parseLiveFeed, type LiveFeedEntry } from "../src/engine/liveFeed";
import { attacksFromEvents } from "../api/_lib/attackFeed";
import { encodeStellarAccount } from "../api/_lib/eventXdr";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");

function seeded(): GameWorld {
  return createInitialWorld(1_800_000_000);
}

function row(id: string, patch: Record<string, unknown> = {}) {
  return {
    id, timestamp: 1_800_000_000, attackerName: "Harbor Syndicate", defenderName: "Stonedstallone",
    method: "driveby", attackerWon: false, cashStolen: "0", ...patch,
  };
}

describe("phantom raid alerts in live play", () => {
  it("reproduces the bug source: the seeded local demo log has the two reported alerts for Crimson Cartel", () => {
    const w = seeded();
    expect(w.enterprises[w.activeProfileId].name).toBe("Crimson Cartel");
    const alerts = collectRaidAlerts({ mode: "play", world: w });
    expect(alerts.map((a) => a.attackerName + "|" + a.method + "|" + (a.won ? "defended" : "lost"))).toEqual([
      "Harbor Syndicate|Drive-by|defended",
      "Velvet Syndicate|Drive-by|defended",
    ]);
  });

  it("live alerts ignore local history entirely and only keep server-tagged incoming on-chain attacks", () => {
    const feed = parseLiveFeed([
      row("other-players", { incoming: false, outgoing: false }),
      row("untagged"),
      row("mine-outgoing", { incoming: true, outgoing: true }),
      row("string-tag", { incoming: "true" }),
      row("real-hit", { incoming: true, outgoing: false, attackerName: "Real Raider" }),
    ]);
    const alerts = collectLiveRaidAlerts(feed);
    expect(alerts.map((a) => a.key)).toEqual(["real-hit"]);
    expect(alerts[0].attackerName).toBe("Real Raider");
    expect(collectLiveRaidAlerts(undefined)).toEqual([]);
    expect(collectLiveRaidAlerts([])).toEqual([]);
  });

  it("live Past Attacks keeps only on-chain attacks involving the player's own enterprise", () => {
    const feed = parseLiveFeed([
      row("a", { incoming: false, outgoing: false }),
      row("b", { incoming: true }),
      row("c", { outgoing: true }),
      row("d"),
    ]);
    expect(liveHistoryForPlayer(feed).map((e) => e.id).sort()).toEqual(["b", "c"]);
  });

  it("wires live play to the on-chain feed, hides alerts until sign-in is known, and labels the panel with the live name", () => {
    expect(app).toContain("if (livePlay) return collectLiveRaidAlerts(liveFeed);");
    expect(app).toContain("if (identityPending) return [];");
    expect(app).toContain("const livePlay = !judges && (chainHire.enabled || google.signedIn || account.authenticated);");
    expect(app).toContain("profileName={alertProfileName}");
    expect(app).not.toContain("profileName={view.myEnterprise.name}");
    expect(app).toContain("history={chainHire.enabled ? liveHistory : mergedAttackHistory}");
    // The /judges demo keeps its simulated alerts.
    expect(app).toContain('collectRaidAlerts({ mode: "judges", world, remote: [], live: false })');
  });

  it("fuzz: randomized local, remote, and feed histories never alert in live mode unless tagged incoming", () => {
    let seed = 0x9e3779b9;
    const rnd = () => {
      seed ^= seed << 13; seed >>>= 0;
      seed ^= seed >>> 17;
      seed ^= seed << 5; seed >>>= 0;
      return seed / 0x100000000;
    };
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
    const names = ["Harbor Syndicate", "Velvet Syndicate", "Crimson Cartel", "Stonedstallone", "<b>x</b>", ""];
    const tags: unknown[] = [true, false, "true", 1, null, undefined, {}, "yes"];
    for (let i = 0; i < 2000; i++) {
      const local = seeded();
      const n = Math.floor(rnd() * 8);
      const raw: unknown[] = [];
      for (let j = 0; j < n; j++) {
        raw.push(row("id-" + Math.floor(rnd() * 5), {
          attackerName: pick(names), defenderName: pick(names),
          incoming: pick(tags), outgoing: pick(tags),
          timestamp: 1_700_000_000 + Math.floor(rnd() * 1e6),
          method: pick(["hack", "invade", "driveby"]),
          attackerWon: rnd() < 0.5,
        }));
      }
      if (rnd() < 0.1) raw.push(null, 42, "junk");
      // Local and remote histories exist but live mode never reads them.
      void collectRaidAlerts({ mode: "play", world: local, remote: local.attackHistory, live: true });
      const feed = parseLiveFeed(raw);
      const alerts = collectLiveRaidAlerts(feed);
      const allowed = new Set(feed.filter((e: LiveFeedEntry) => e.incoming === true && e.outgoing !== true).map((e) => e.id.replace(/[^A-Za-z0-9_-]/g, "_")));
      for (const a of alerts) expect(allowed.has(a.key)).toBe(true);
      if (rnd() < 0.5) {
        const untagged = collectLiveRaidAlerts(parseLiveFeed(raw.map((r) => (r && typeof r === "object" ? { ...(r as object), incoming: undefined, outgoing: undefined } : r))));
        expect(untagged).toEqual([]);
      }
      for (const e of liveHistoryForPlayer(feed)) expect(e.incoming === true || e.outgoing === true).toBe(true);
    }
  });

  it("fuzz: malformed feeds never throw and never produce alerts", () => {
    const junk: unknown[] = [undefined, null, 0, "x", {}, [], [null], [[]], { length: 1e9 }];
    for (const j of junk) {
      expect(collectLiveRaidAlerts(parseLiveFeed(j))).toEqual([]);
      expect(liveHistoryForPlayer(parseLiveFeed(j))).toEqual([]);
    }
  });
});

function u32(n: number): number[] { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
function sym(v: string): number[] { const b = [...v].map((c) => c.charCodeAt(0)); return [...u32(15), ...u32(b.length), ...b, ...Array((4 - (b.length % 4)) % 4).fill(0)]; }
function acct(fill: number): number[] { return [...u32(18), ...u32(0), ...u32(0), ...Array(32).fill(fill)]; }
function b64(bytes: number[]): string { return btoa(String.fromCharCode(...bytes)); }
function attackEvent(attacker: number, defender: number, won: boolean) {
  const value = [
    ...u32(17), ...u32(1), ...u32(3),
    ...sym("attacker_won"), ...u32(0), ...u32(won ? 1 : 0),
    ...sym("cash_stolen"), ...u32(10), ...u32(0), ...u32(0), ...u32(0), ...u32(0),
    ...sym("method"), ...sym("drive_by"),
  ];
  return {
    id: "evt-" + attacker + "-" + defender,
    ledgerClosedAt: "2026-12-31T20:00:00Z",
    topic: [b64(sym("attack_resolved_event")), b64(u32(3).concat(u32(1))), b64(acct(attacker)), b64(acct(defender))],
    value: b64(value),
  };
}
const addr = (fill: number) => encodeStellarAccount(new Uint8Array(32).fill(fill));

describe("server feed viewer tags", () => {
  it("tags incoming and outgoing attacks by address without exposing addresses", () => {
    const events = [attackEvent(2, 1, false), attackEvent(1, 3, true), attackEvent(4, 5, true)];
    const names = new Map([[addr(1), "Me"], [addr(2), "Raider"]]);
    const rows = attacksFromEvents(events, names, addr(1));
    expect(rows).toHaveLength(3);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId["evt-2-1"]).toMatchObject({ incoming: true, outgoing: false });
    expect(byId["evt-1-3"]).toMatchObject({ incoming: false, outgoing: true });
    expect(byId["evt-4-5"]).toMatchObject({ incoming: false, outgoing: false });
    expect(JSON.stringify(rows)).not.toMatch(/G[A-Z2-7]{55}/);
    const untagged = attacksFromEvents(events, names);
    for (const r of untagged) expect("incoming" in r).toBe(false);
    const feed = parseLiveFeed(JSON.parse(JSON.stringify(rows)));
    expect(collectLiveRaidAlerts(feed).map((a) => a.attackerName)).toEqual(["Raider"]);
    expect(liveHistoryForPlayer(feed).map((e) => e.id).sort()).toEqual(["evt-1-3", "evt-2-1"]);
  });

  it("exports attacksFromEvents with an optional viewer argument", () => {
    expect(attacksFromEvents([], new Map(), "GVIEWER")).toEqual([]);
    expect(attacksFromEvents(null, new Map(), null)).toEqual([]);
  });
});
