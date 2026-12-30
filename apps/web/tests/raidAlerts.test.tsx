import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Root } from "../src/Root";
import { RaidAlertList } from "../src/components/RaidAlerts";
import { ONE_USDC } from "../src/engine/constants";
import { attackEnterprise, type GameWorld } from "../src/engine/gameEngine";
import { createJudgesWorld } from "../src/engine/judgesDemo";
import {
  alertStorageKey, alertTimeAgo, clearJudgesAlerts, collectRaidAlerts,
  loadReadAlerts, markAllAlertsRead, unreadAlerts,
} from "../src/engine/raidAlerts";
import type { AttackHistoryEntry } from "../src/engine/attackHistory";

let data: Map<string, string>;
let storage: Storage;
let fetchMock: ReturnType<typeof vi.fn>;
let location: { pathname: string; hash: string; search: string };

beforeEach(() => {
  data = new Map();
  storage = {
    get length() { return data.size; },
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
  };
  location = { pathname: "/play", hash: "", search: "" };
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ configured: false })));
  vi.stubGlobal("window", { location, localStorage: storage });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function incoming(w: GameWorld): GameWorld {
  w.attackHistory = [];
  const me = w.enterprises[w.activeProfileId];
  me.protectionUntil = w.now;
  return attackEnterprise(w, "ent_harbor_syndicate", me.id, "drive_by", { hitmen: 0, thugs: 5, bodyguards: 0 }).world;
}

function copy(base: AttackHistoryEntry, id: string, patch: Partial<AttackHistoryEntry> = {}): AttackHistoryEntry {
  return { ...base, id, ...patch };
}

describe("raid alerts", () => {
  it("counts only incoming attacks, persists read state, and detects new hits", () => {
    const w = incoming(createJudgesWorld());
    const me = w.activeProfileId;
    const base = w.attackHistory![0];
    w.attackHistory = [
      base,
      copy(base, "second-hit"),
      copy(base, "outgoing", { attackerId: me, defenderId: "ent_harbor_syndicate" }),
      copy(base, "unrelated", { attackerId: "ent_other", defenderId: "ent_another" }),
    ];
    const alerts = collectRaidAlerts({ mode: "play", world: w });
    expect(alerts).toHaveLength(2);
    expect(unreadAlerts(alerts, loadReadAlerts("play", me))).toHaveLength(2);

    markAllAlertsRead("play", me, alerts);
    expect(unreadAlerts(alerts, loadReadAlerts("play", me))).toHaveLength(0);

    w.attackHistory = [copy(base, "third-hit"), ...w.attackHistory];
    const next = collectRaidAlerts({ mode: "play", world: w });
    expect(unreadAlerts(next, loadReadAlerts("play", me)).map((a) => a.key)).toEqual(["third-hit"]);
    expect(renderToStaticMarkup(<Root location={{ pathname: "/judges", hash: "" }} />)).toContain("raid-alerts-btn");
  });

  it("merges matching live attacks by profile or wallet id and deduplicates", () => {
    const w = incoming(createJudgesWorld());
    const me = w.activeProfileId;
    const base = w.attackHistory![0];
    const remote = [
      base,
      copy(base, "live-hit", { defenderId: "wallet-alias", outcome: "attacker_won", usdcLootedStroops: 4n * ONE_USDC }),
      copy(base, "same-name", { defenderId: "someone-else", defenderName: w.enterprises[me].name }),
    ];
    expect(collectRaidAlerts({ mode: "play", world: w, remote, live: false })).toHaveLength(1);
    const alerts = collectRaidAlerts({ mode: "play", world: w, remote, live: true, liveId: "wallet-alias" });
    expect(alerts.map((a) => a.key).sort()).toEqual([base.id.slice(0, 80), "live-hit"].sort());
    const live = alerts.find((a) => a.key === "live-hit")!;
    expect(live.won).toBe(false);
    expect(live.lost).toBe(4n * ONE_USDC);
    const html = renderToStaticMarkup(<RaidAlertList alerts={alerts} read={[]} now={w.now + 120} />);
    expect(html).toContain(base.attackerName);
    expect(html).toContain("Drive-by");
    expect(html).toContain("Lost $4.00");
    expect(html).toContain("2m ago");
    expect(alertTimeAgo(10, 20)).toBe("Just now");
  });

  it("keeps read state separate for each profile and game mode", () => {
    const w = incoming(createJudgesWorld());
    const me = w.activeProfileId;
    const alerts = collectRaidAlerts({ mode: "judges", world: w });
    expect(alerts).toHaveLength(1);
    markAllAlertsRead("play", me, alerts);
    expect(loadReadAlerts("judges", me)).toEqual([]);
    expect(loadReadAlerts("play", "ent_harbor_syndicate")).toEqual([]);

    markAllAlertsRead("judges", me, alerts);
    expect(loadReadAlerts("judges", me)).toHaveLength(1);
    clearJudgesAlerts();
    expect(loadReadAlerts("judges", me)).toEqual([]);
    expect(loadReadAlerts("play", me)).toHaveLength(1);
  });

  it("renders judges alerts without live data or live API calls", () => {
    location.pathname = "/judges";
    const w = incoming(createJudgesWorld());
    const base = w.attackHistory![0];
    const remote = [copy(base, "remote-hit", { attackerName: "Remote Only Player" })];
    for (const mode of ["judges", "play"] as const) {
      const alerts = collectRaidAlerts({ mode, world: w, remote, live: true });
      expect(alerts).toHaveLength(1);
      expect(alerts[0].attackerName).not.toBe("Remote Only Player");
    }
    const html = renderToStaticMarkup(<Root location={{ pathname: "/judges", hash: "" }} />);
    expect(html).toContain("raid-alerts-btn");
    const alerts = collectRaidAlerts({ mode: "judges", world: w });
    markAllAlertsRead("judges", w.activeProfileId, alerts);
    renderToStaticMarkup(<RaidAlertList alerts={alerts} read={loadReadAlerts("judges", w.activeProfileId)} now={w.now} />);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    "{broken",
    "null",
    "[]",
    "42",
    '{"version":1,"read":"all"}',
    '{"version":1,"read":[3]}',
    '{"version":2,"read":[]}',
    "x".repeat(100_001),
  ])("treats corrupt alert storage as unread (%#)", (raw) => {
    const w = incoming(createJudgesWorld());
    const me = w.activeProfileId;
    data.set(alertStorageKey("play", me), raw);
    const alerts = collectRaidAlerts({ mode: "play", world: w });
    expect(loadReadAlerts("play", me)).toEqual([]);
    expect(unreadAlerts(alerts, loadReadAlerts("play", me))).toHaveLength(1);
    markAllAlertsRead("play", me, alerts);
    expect(unreadAlerts(alerts, loadReadAlerts("play", me))).toHaveLength(0);
  });

  it("keeps alerts readable in memory when browser storage is unavailable", () => {
    const w = incoming(createJudgesWorld());
    const me = w.activeProfileId + "-blocked";
    vi.stubGlobal("window", {
      location,
      get localStorage(): Storage { throw new Error("blocked"); },
    });
    const alerts = collectRaidAlerts({ mode: "play", world: w });
    expect(loadReadAlerts("play", me)).toEqual([]);
    markAllAlertsRead("play", me, alerts);
    expect(loadReadAlerts("play", me)).toEqual(alerts.map((a) => a.key));
  });
});
