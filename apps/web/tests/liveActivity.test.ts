import { PRESENCE_KEY } from "../src/engine/presence";
import { describe, expect, it } from "vitest";
import { ONE_USDC, PROTECTION_DURATION_SECS } from "../src/engine/constants";
import {
  advanceTime,
  attackEnterprise,
  checkSolvency,
  createInitialWorld,
  createProfile,
  deleteProfile,
  hireUnits,
  switchProfile,
  type GameWorld,
} from "../src/engine/gameEngine";
import {
  appendAttackHistory,
  ATTACK_HISTORY_CAP,
  filterAttackHistory,
  normalizeAttackHistory,
  viewerResult,
  type AttackHistoryEntry,
} from "../src/engine/attackHistory";
import { loadWorld, saveWorld, STORAGE_KEY } from "../src/engine/storage";
import {
  buildPresenceView,
  loadPresence,
  mergePresence,
  ONLINE_WINDOW_MS,
  IDLE_WINDOW_MS,
  parsePresence,
  prunePresence,
  recordHeartbeat,
  statusFromAge,
  formatRelativeActivity,
} from "../src/engine/presence";

class MemoryStorage {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}

const serialize = (w: GameWorld) => JSON.stringify(w, (_k, v) => (typeof v === "bigint" ? `__bi:${v}` : v));

const CRIMSON = "ent_crimson_cartel";
const HARBOR = "ent_harbor_syndicate";
const BOT = "ent_velvet_syndicate";

/** World past the 24h shield with strong crews on both playable profiles. */
function battleWorld(): GameWorld {
  let w = advanceTime(createInitialWorld(1_700_000_000), 3 * 3600);
  w = hireUnits(w, CRIMSON, "bodyguard", 8);
  w = hireUnits(w, HARBOR, "hitman", 8);
  w = hireUnits(w, HARBOR, "bodyguard", 4);
  return advanceTime(w, PROTECTION_DURATION_SECS + 60);
}

describe("Past Attacks battle log", () => {
  it("seeds the demo log newest-first, consistent with W/L records, without exposing the Bot Thief", () => {
    const w = createInitialWorld(1_700_000_000);
    const h = w.attackHistory!;
    expect(h.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < h.length; i++) expect(h[i - 1].timestamp).toBeGreaterThanOrEqual(h[i].timestamp);
    for (const ent of Object.values(w.enterprises)) {
      const wins = h.filter((e) => viewerResult(e, ent.id) === "won").length;
      const losses = h.filter((e) => viewerResult(e, ent.id) === "lost").length;
      expect(ent.wins).toBe(wins);
      expect(ent.losses).toBe(losses);
    }
    const methods = new Set(h.map((e) => e.method));
    expect(methods).toEqual(new Set(["hack", "invade", "driveby"]));
    expect(new Set(h.map((e) => e.outcome))).toEqual(new Set(["attacker_won", "defender_held"]));
    const json = JSON.stringify(h, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).toLowerCase();
    expect(json).not.toContain("bot");
    expect(json).not.toContain("thief");
    expect(checkSolvency(w).exactMatch).toBe(true);
  });

  it("records hack, invade, and drive-by raids with both outcomes, loot, and casualties", () => {
    let w = battleWorld();
    const before = w.attackHistory!.length;

    // Drive-by: Crimson thugs vs Harbor
    let res = attackEnterprise(w, CRIMSON, HARBOR, "drive_by", { hitmen: 0, thugs: w.enterprises[CRIMSON].thugs, bodyguards: 0 });
    w = res.world;
    let top = w.attackHistory![0];
    expect(top.method).toBe("driveby");
    expect(top.attackerId).toBe(CRIMSON);
    expect(top.defenderId).toBe(HARBOR);
    expect(top.outcome).toBe(res.outcome.attackerWon ? "attacker_won" : "defender_held");
    expect(top.usdcLootedStroops).toBe(res.outcome.cashStolen + res.outcome.jackpotPayout);
    expect(top.attackerLosses).toEqual(res.outcome.attackerLosses);
    expect(top.defenderLosses).toEqual(res.outcome.defenderLosses);
    expect(top.timestamp).toBe(w.now);

    // Hack: Crimson bodyguards vs Harbor (after 1h cooldown)
    w = advanceTime(w, 3600);
    res = attackEnterprise(w, CRIMSON, HARBOR, "hack", { hitmen: 0, thugs: 0, bodyguards: w.enterprises[CRIMSON].bodyguards });
    w = res.world;
    top = w.attackHistory![0];
    expect(top.method).toBe("hack");

    // Invade HQ: Harbor vs Crimson
    const h = w.enterprises[HARBOR];
    res = attackEnterprise(w, HARBOR, CRIMSON, "invade_hq", { hitmen: h.hitmen, thugs: h.thugs, bodyguards: h.bodyguards });
    w = res.world;
    top = w.attackHistory![0];
    expect(top.method).toBe("invade");
    expect(top.attackerName).toBe("Harbor Syndicate");
    expect(top.defenderName).toBe("Crimson Cartel");

    expect(w.attackHistory!.length).toBe(before + 3);
    const outcomes = new Set(w.attackHistory!.slice(0, 3).map((e) => e.outcome));
    expect(outcomes.size).toBeGreaterThanOrEqual(1);
    expect(checkSolvency(w).exactMatch).toBe(true);
  });

  it("produces both attacker_won and defender_held live outcomes", () => {
    let w = battleWorld();
    const seen = new Set<string>();
    // Weak drive-by by Harbor thugs against Crimson tends to be held; strong invade wins.
    const a = attackEnterprise(w, HARBOR, CRIMSON, "drive_by", { hitmen: 0, thugs: 1, bodyguards: 0 });
    w = a.world; seen.add(w.attackHistory![0].outcome);
    const c = w.enterprises[CRIMSON];
    const b = attackEnterprise(w, CRIMSON, HARBOR, "invade_hq", { hitmen: c.hitmen, thugs: c.thugs, bodyguards: c.bodyguards });
    w = b.world; seen.add(w.attackHistory![0].outcome);
    w = advanceTime(w, 3600);
    const hh = w.enterprises[HARBOR];
    const d = attackEnterprise(w, HARBOR, CRIMSON, "invade_hq", { hitmen: hh.hitmen, thugs: hh.thugs, bodyguards: hh.bodyguards });
    w = d.world; seen.add(w.attackHistory![0].outcome);
    expect(seen.has("attacker_won")).toBe(true);
    expect(seen.has("defender_held")).toBe(true);
  });

  it("does not record raids rejected by protection or rank rules", () => {
    const fresh = createInitialWorld(1_700_000_000);
    const before = fresh.attackHistory!.length;
    expect(() => attackEnterprise(fresh, CRIMSON, HARBOR, "drive_by", { hitmen: 0, thugs: 1, bodyguards: 0 })).toThrow();
    expect(fresh.attackHistory!.length).toBe(before);
  });

  it("round-trips BigInt stroop loot through localStorage exactly", () => {
    let w = battleWorld();
    const c = w.enterprises[CRIMSON];
    w = attackEnterprise(w, CRIMSON, HARBOR, "invade_hq", { hitmen: c.hitmen, thugs: c.thugs, bodyguards: c.bodyguards }).world;
    const store = new MemoryStorage();
    saveWorld(w, store);
    const loaded = loadWorld(store);
    expect(loaded.attackHistory!.length).toBe(w.attackHistory!.length);
    loaded.attackHistory!.forEach((e, i) => {
      expect(typeof e.usdcLootedStroops).toBe("bigint");
      expect(e.usdcLootedStroops).toBe(w.attackHistory![i].usdcLootedStroops);
      expect(e.id).toBe(w.attackHistory![i].id);
    });
  });

  it("migrates pre-history saves: seeds untouched demo saves, keeps played records, survives corrupt history", () => {
    const base = createInitialWorld(1_700_000_000);
    const legacy = JSON.parse(serialize(base));
    delete legacy.attackHistory;
    for (const ent of Object.values(legacy.enterprises) as Array<{ wins: number; losses: number }>) { ent.wins = 0; ent.losses = 0; }
    const store = new MemoryStorage();
    store.setItem(STORAGE_KEY, JSON.stringify(legacy));
    const migrated = loadWorld(store);
    expect(migrated.attackHistory!.length).toBeGreaterThan(0);

    const played = JSON.parse(serialize(base));
    delete played.attackHistory;
    played.enterprises[CRIMSON].wins = 4;
    const store2 = new MemoryStorage();
    store2.setItem(STORAGE_KEY, JSON.stringify(played));
    const migrated2 = loadWorld(store2);
    expect(migrated2.attackHistory).toEqual([]);
    expect(migrated2.enterprises[CRIMSON].wins).toBe(4);

    const corrupt = JSON.parse(serialize(base));
    corrupt.attackHistory = [null, 42, { attackerId: "x" }, "junk", ...JSON.parse(serialize(base)).attackHistory, { ...JSON.parse(serialize(base)).attackHistory[0], usdcLootedStroops: "not-a-number" }];
    const store3 = new MemoryStorage();
    store3.setItem(STORAGE_KEY, JSON.stringify(corrupt));
    const loaded3 = loadWorld(store3);
    expect(loaded3.attackHistory!.length).toBe(base.attackHistory!.length);
    for (const e of loaded3.attackHistory!) expect(typeof e.usdcLootedStroops).toBe("bigint");

    const notArray = JSON.parse(serialize(base));
    notArray.attackHistory = { bad: true };
    const store4 = new MemoryStorage();
    store4.setItem(STORAGE_KEY, JSON.stringify(notArray));
    expect(Array.isArray(loadWorld(store4).attackHistory)).toBe(true);
  });

  it("filters All / My Syndicate / Wins / Losses accurately per viewer", () => {
    const w = createInitialWorld(1_700_000_000);
    const h = w.attackHistory!;
    expect(filterAttackHistory(h, "all", CRIMSON)).toHaveLength(h.length);
    const mine = filterAttackHistory(h, "mine", CRIMSON);
    expect(mine.every((e) => e.attackerId === CRIMSON || e.defenderId === CRIMSON)).toBe(true);
    expect(mine.length).toBe(h.filter((e) => e.attackerId === CRIMSON || e.defenderId === CRIMSON).length);
    const wins = filterAttackHistory(h, "wins", CRIMSON);
    const losses = filterAttackHistory(h, "losses", CRIMSON);
    expect(wins.length).toBe(w.enterprises[CRIMSON].wins);
    expect(losses.length).toBe(w.enterprises[CRIMSON].losses);
    expect(wins.length + losses.length).toBe(mine.length);
    const harborWins = filterAttackHistory(h, "wins", HARBOR);
    expect(harborWins.length).toBe(w.enterprises[HARBOR].wins);
    expect(filterAttackHistory(undefined, "all", CRIMSON)).toEqual([]);
  });

  it("STRESS: 200+ raids keep the 100-entry cap, newest-first order, and exact USDC conservation", () => {
    let w = battleWorld();
    w.roundEnd = w.now + 10_000_000;
    let raids = 0;
    for (let i = 0; i < 2000 && raids <= 220; i++) {
      w = advanceTime(w, 600);
      const attackerId = i % 2 === 0 ? CRIMSON : HARBOR;
      const defenderId = i % 3 === 0 ? BOT : attackerId === CRIMSON ? HARBOR : CRIMSON;
      const methods = ["drive_by", "hack", "invade_hq"] as const;
      const m = methods[i % 3];
      const unit = m === "drive_by" ? "thug" : m === "hack" ? "bodyguard" : "hitman";
      const a = w.enterprises[attackerId];
      const owned = unit === "thug" ? a.thugs : unit === "bodyguard" ? a.bodyguards : a.hitmen;
      if (owned < 3 && a.turns >= 6) {
        try { w = hireUnits(w, attackerId, unit, 3); } catch { /* insufficient funds */ }
      }
      const b = w.enterprises[attackerId];
      const force = m === "drive_by"
        ? { hitmen: 0, thugs: b.thugs, bodyguards: 0 }
        : m === "hack"
        ? { hitmen: 0, thugs: 0, bodyguards: b.bodyguards }
        : { hitmen: b.hitmen, thugs: b.thugs, bodyguards: b.bodyguards };
      if (force.hitmen + force.thugs + force.bodyguards === 0) continue;
      try {
        w = attackEnterprise(w, attackerId, defenderId, m, force).world;
        raids++;
      } catch {
        // Rank or protection rejection; skip.
      }
      const hist = w.attackHistory!;
      expect(hist.length).toBeLessThanOrEqual(ATTACK_HISTORY_CAP);
      for (let k = 1; k < hist.length; k++) expect(hist[k - 1].timestamp).toBeGreaterThanOrEqual(hist[k].timestamp);
      const solv = checkSolvency(w);
      expect(solv.exactMatch).toBe(true);
      expect(solv.isSolvent).toBe(true);
    }
    expect(raids).toBeGreaterThan(200);
    expect(w.attackHistory!.length).toBe(ATTACK_HISTORY_CAP);
    // Newest entry is the latest raid.
    expect(w.attackHistory![0].timestamp).toBe(w.now);

    const store = new MemoryStorage();
    saveWorld(w, store);
    expect(loadWorld(store).attackHistory!.length).toBe(ATTACK_HISTORY_CAP);
  });

  it("appendAttackHistory caps at 100 and normalize handles oversized arrays", () => {
    const w = createInitialWorld(1_700_000_000);
    let hist: AttackHistoryEntry[] = [];
    const base = w.attackHistory![0];
    for (let i = 0; i < 150; i++) hist = appendAttackHistory(hist, { ...base, id: `x${i}`, timestamp: base.timestamp + i });
    expect(hist.length).toBe(100);
    expect(hist[0].id).toBe("x149");
    expect(normalizeAttackHistory([...hist, ...hist]).length).toBe(100);
  });
});

describe("Who's Online presence", () => {
  const NOW = 1_800_000_000_000;

  it("maps ages to Online / Idle / Offline", () => {
    expect(statusFromAge(0)).toBe("online");
    expect(statusFromAge(ONLINE_WINDOW_MS - 1)).toBe("online");
    expect(statusFromAge(ONLINE_WINDOW_MS)).toBe("idle");
    expect(statusFromAge(IDLE_WINDOW_MS - 1)).toBe("idle");
    expect(statusFromAge(IDLE_WINDOW_MS)).toBe("offline");
    expect(formatRelativeActivity(5_000, "online")).toBe("Active now");
    expect(formatRelativeActivity(125_000, "idle")).toBe("2m ago");
    expect(formatRelativeActivity(3 * 3_600_000, "offline")).toBe("3h ago");
  });

  it("uses real heartbeats from other tabs and marks the viewer active", () => {
    const w = createInitialWorld(1_700_000_000);
    const view = buildPresenceView(w, { [HARBOR]: NOW - 30_000 }, NOW, CRIMSON);
    const self = view.entries.find((e) => e.id === CRIMSON)!;
    const harbor = view.entries.find((e) => e.id === HARBOR)!;
    expect(self.isSelf).toBe(true);
    expect(self.status).toBe("online");
    expect(self.activityLabel).toBe("Active now");
    expect(harbor.status).toBe("online");
    const idle = buildPresenceView(w, { [HARBOR]: NOW - 5 * 60_000 }, NOW, CRIMSON).entries.find((e) => e.id === HARBOR)!;
    expect(idle.status).toBe("idle");
    expect(idle.activityLabel).toBe("5m ago");
  });

  it("is resilient to future, invalid, and corrupt timestamps and corrupt storage", () => {
    const w = createInitialWorld(1_700_000_000);
    for (const bad of [NOW + 10 * 86_400_000, Number.NaN, -5, Infinity, "abc" as unknown as number]) {
      const view = buildPresenceView(w, { [HARBOR]: bad, [BOT]: NOW + 5_000 }, NOW, CRIMSON);
      for (const e of view.entries) {
        expect(["online", "idle", "offline"]).toContain(e.status);
        expect(Number.isFinite(e.lastActiveMs)).toBe(true);
        expect(e.lastActiveMs).toBeLessThanOrEqual(NOW);
      }
    }
    expect(parsePresence("{broken")).toEqual({});
    expect(parsePresence("null")).toEqual({});
    expect(parsePresence(JSON.stringify({ beats: [1, 2] }))).toEqual({});
    expect(parsePresence(JSON.stringify({ beats: { a: "x", b: null, __proto__x: 5, ok: NOW } }))).toEqual({ ok: NOW });
    const store = new MemoryStorage();
    store.setItem(PRESENCE_KEY, "<<<");
    expect(loadPresence(store)).toEqual({});
  });

  it("records heartbeats without clobbering other tabs and merges newest", () => {
    const store = new MemoryStorage();
    recordHeartbeat(CRIMSON, NOW, store);
    recordHeartbeat(HARBOR, NOW - 1000, store);
    const beats = loadPresence(store);
    expect(beats[CRIMSON]).toBe(NOW);
    expect(beats[HARBOR]).toBe(NOW - 1000);
    expect(mergePresence({ a: 5, b: 9 }, { a: 7, b: 1 })).toEqual({ a: 7, b: 9 });
  });

  it("never leaks hidden intel or Bot Thief identity, and treats the Bot Thief like any syndicate", () => {
    let w = createInitialWorld(1_700_000_000);
    w = createProfile(w, "<b>Night</b> Owls", 25n * ONE_USDC);
    const view = buildPresenceView(w, { [BOT]: NOW - 10_000, [HARBOR]: NOW - 10_000 }, NOW, CRIMSON);
    const allowed = new Set(["id", "name", "rankTier", "isSelf", "status", "lastActiveMs", "activityLabel"]);
    for (const e of view.entries) {
      for (const k of Object.keys(e)) expect(allowed.has(k)).toBe(true);
      expect(e.name).not.toContain("<");
    }
    const json = JSON.stringify(view).toLowerCase();
    expect(json).not.toContain("bot");
    expect(json).not.toContain("thief");
    expect(json).not.toContain("cash");
    expect(json).not.toContain("defense");
    expect(json).not.toContain("isplayable");
    expect(view.entries.some((e) => e.id === BOT)).toBe(true);
    // Without real heartbeats, neither old player profiles nor demo rivals appear online.
    for (let t = NOW; t < NOW + 24 * 3_600_000; t += 60_000) {
      expect(buildPresenceView(w, {}, t, CRIMSON).entries.map((e) => e.id)).toEqual([CRIMSON]);
    }
    // The isolated judges demo may still simulate rivals, using only id + clock.
    const statuses = new Set<string>();
    for (let t = NOW; t < NOW + 24 * 3_600_000; t += 60_000) {
      for (const e of buildPresenceView(w, {}, t, CRIMSON, { demoSimulation: true }).entries) if (!e.isSelf) statuses.add(e.status);
    }
    expect(statuses).toEqual(new Set(["online", "idle", "offline"]));
  });

  it("updates presence on profile switch and prunes deleted profiles", () => {
    let w = createInitialWorld(1_700_000_000);
    const store = new MemoryStorage();
    recordHeartbeat(w.activeProfileId, NOW - 60_000, store);
    w = switchProfile(w, HARBOR);
    recordHeartbeat(w.activeProfileId, NOW, store);
    const beats = loadPresence(store);
    const view = buildPresenceView(w, beats, NOW + 1000, HARBOR);
    expect(view.entries.find((e) => e.id === HARBOR)!.status).toBe("online");
    expect(view.entries.find((e) => e.id === CRIMSON)!.status).toBe("online");
    const later = buildPresenceView(w, beats, NOW + 4 * 60_000, HARBOR);
    expect(later.entries.find((e) => e.id === CRIMSON)!.status).toBe("idle");

    w = deleteProfile(w, CRIMSON);
    const pruned = prunePresence(beats, w);
    expect(pruned[CRIMSON]).toBeUndefined();
    expect(buildPresenceView(w, pruned, NOW, HARBOR).entries.some((e) => e.id === CRIMSON)).toBe(false);
  });

  it("STRESS: 5,000 presence computations stay consistent and bounded", () => {
    const w = createInitialWorld(1_700_000_000);
    for (let i = 0; i < 5000; i++) {
      const now = NOW + i * 7_919;
      const beat = NOW + (i % 7) * 60_000;
      const v = buildPresenceView(w, { [HARBOR]: beat }, now, CRIMSON);
      const expected = beat <= now + 60_000 && now - Math.min(beat, now) < IDLE_WINDOW_MS ? 2 : 1;
      expect(v.entries.length).toBe(expected);
      expect(v.onlineCount).toBe(v.entries.filter((e) => e.status === "online").length);
      expect(v.onlineCount).toBeGreaterThanOrEqual(1);
    }
  });
});
