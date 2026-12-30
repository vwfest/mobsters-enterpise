import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Root } from "../src/Root";
import { ONE_USDC } from "../src/engine/constants";
import {
  attackEnterprise, checkSolvency, createInitialWorld, getFogOfWarView,
  hireUnits, scoutEnterprise,
} from "../src/engine/gameEngine";
import {
  createJudgesWorld, JUDGES_CHECKLIST_KEY, JUDGES_STORAGE_KEY,
  loadJudgesChecklist, loadJudgesWorld, resetJudgesDemo,
  saveJudgesChecklist, saveJudgesWorld,
} from "../src/engine/judgesDemo";
import {
  fetchRemoteAttacks, fetchRemotePresence, postAttackRecord, postPresenceHeartbeat,
} from "../src/engine/liveSync";
import { loadWorld, saveWorld, STORAGE_KEY } from "../src/engine/storage";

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
  location = { pathname: "/judges", hash: "", search: "" };
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ configured: false })));
  vi.stubGlobal("window", { location, localStorage: storage });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("isolated judges demo", () => {
  it("saves a separate funded world and leaves the normal player's save untouched", () => {
    saveWorld(createInitialWorld(), storage);
    const original = data.get(STORAGE_KEY);
    let w = loadJudgesWorld(storage);
    expect(w.enterprises[w.activeProfileId].cash).toBeGreaterThan(400n * ONE_USDC);
    w = hireUnits(w, w.activeProfileId, "thug", 1);
    saveJudgesWorld(w, storage);
    expect(JUDGES_STORAGE_KEY).not.toBe(STORAGE_KEY);
    expect(data.has(JUDGES_STORAGE_KEY)).toBe(true);
    expect(loadJudgesWorld(storage).enterprises[w.activeProfileId].thugs).toBe(w.enterprises[w.activeProfileId].thugs);
    expect(data.get(STORAGE_KEY)).toBe(original);
    expect(loadWorld(storage).enterprises[w.activeProfileId].cash).toBeLessThan(200n * ONE_USDC);
  });

  it("supports the full playable checklist and resets only the demo", () => {
    saveWorld(createInitialWorld(), storage);
    const original = data.get(STORAGE_KEY);
    let w = createJudgesWorld();
    const me = w.activeProfileId;
    w = hireUnits(w, me, "thug", 2);
    const scout = scoutEnterprise(w, me, "ent_harbor_syndicate", 5n * ONE_USDC, 0);
    expect(scout.outcome.succeeded).toBe(true);
    w = scout.world;
    const force = { hitmen: 0, thugs: 20, bodyguards: 0 };
    w = attackEnterprise(w, me, "ent_harbor_syndicate", "drive_by", force).world;
    w = attackEnterprise(w, me, w.botThiefId, "drive_by", force).world;
    expect(w.attackHistory).toHaveLength(2);
    expect(checkSolvency(w).exactMatch).toBe(true);
    saveJudgesWorld(w, storage);
    saveJudgesChecklist(["hire", "scout", "raid", "thief", "history", "rankings"], storage);

    resetJudgesDemo(storage);
    const fresh = loadJudgesWorld(storage);
    expect(fresh.attackHistory).toHaveLength(0);
    expect(fresh.activeProfileId).toBe(me);
    expect(getFogOfWarView(fresh).directory.every((d) => !d.intel)).toBe(true);
    expect(loadJudgesChecklist(storage)).toEqual([]);
    expect(data.get(STORAGE_KEY)).toBe(original);
  });

  it.each([
    "{broken",
    "null",
    "[]",
    '{"schemaVersion":1}',
  ])("falls back cleanly for corrupt save %s", (raw) => {
    data.set(JUDGES_STORAGE_KEY, raw);
    data.set(JUDGES_CHECKLIST_KEY, '{"bad":true}');
    const w = loadJudgesWorld(storage);
    expect(getFogOfWarView(w).myEnterprise.name).toBe("Crimson Cartel");
    expect(w.enterprises[w.activeProfileId].turns).toBe(300);
    expect(loadJudgesChecklist(storage)).toEqual([]);
    expect(data.has(STORAGE_KEY)).toBe(false);
  });

  it("falls back when a saved judges world is missing nested game data", () => {
    saveJudgesWorld(createJudgesWorld(), storage);
    const saved = JSON.parse(data.get(JUDGES_STORAGE_KEY)!);
    delete saved.logs;
    saved.now += 10;
    data.set(JUDGES_STORAGE_KEY, JSON.stringify(saved));
    expect(Array.isArray(loadJudgesWorld(storage).logs)).toBe(true);
  });

  it("renders /judges without opening the wallet flow or calling live sync", async () => {
    location.hash = "#rivals";
    const html = renderToStaticMarkup(React.createElement(Root, { location: { pathname: "/judges", hash: "#rivals" } }));
    expect(html).toContain("Hackathon Judges Demo");
    expect(html).toContain("Reset Demo");
    expect(html).toContain("https://stellar.expert/explorer/testnet/contract/");
    expect(html.replaceAll("<!-- -->", "")).toContain("Target: Harbor Syndicate");

    expect(await postPresenceHeartbeat({ player_id: "judge", enterprise_name: "Judge", rank_tier: 1, network_mode: "sandbox" }))
      .toEqual({ ok: false, mode: "local" });
    expect((await fetchRemotePresence()).players).toEqual([]);
    expect((await fetchRemoteAttacks(0)).attacks).toEqual([]);
    let w = createJudgesWorld();
    w = attackEnterprise(w, w.activeProfileId, "ent_harbor_syndicate", "drive_by", { hitmen: 0, thugs: 5, bodyguards: 0 }).world;
    await postAttackRecord(w.attackHistory![0], "sandbox", 0);
    expect(fetchMock).not.toHaveBeenCalled();

    location.pathname = "/play";
    await fetchRemotePresence();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
