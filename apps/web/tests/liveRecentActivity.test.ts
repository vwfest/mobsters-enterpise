import { describe, expect, it } from "vitest";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { activityFromEvents } from "../api/_lib/activityFeed";
import { parseLiveActivity } from "../src/engine/liveFeed";

const fx = JSON.parse(readFileSync(new URL("./fixtures/live-attack-events.json", import.meta.url), "utf8")) as { rpcEvents: unknown[] };
const MOBENT = "GAJ7YF7FTIH7IE546PUI2BLU654AL7CQWLEHLSODC6J3MUJJOUW3RPJT";
const STONED = "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG";
const names = new Map([[MOBENT, "MOBENT"], [STONED, "Stonedstallone"]]);

describe("HQ Recent Activity from real on-chain events", () => {
  it("lists MOBENT's repelled raid on Stonedstallone and its hires", () => {
    const rows = activityFromEvents(fx.rpcEvents, names, MOBENT);
    expect(rows.some((r) => r.title === "Raid Repelled" && r.detail.includes("Stonedstallone"))).toBe(true);
    expect(rows.some((r) => r.title === "Crew Hired")).toBe(true);
    expect(rows.some((r) => r.title === "Vault Raided" && r.detail.includes("Stonedstallone"))).toBe(true);
  });

  it("lists Stonedstallone's defense, winning revenge, and the revenge right", () => {
    const rows = activityFromEvents(fx.rpcEvents, names, STONED);
    expect(rows.some((r) => r.title === "Defense Held" && r.detail.includes("MOBENT"))).toBe(true);
    expect(rows.some((r) => r.title === "Raid Victory" && r.detail.includes("$10.47"))).toBe(true);
    expect(rows.some((r) => r.title === "Revenge Available")).toBe(true);
    expect(rows.some((r) => r.title === "Crew Hired" && r.detail.includes("124 Bodyguards"))).toBe(true);
  });

  it("never leaks addresses and ignores unrelated viewers", () => {
    for (const viewer of [MOBENT, STONED]) {
      expect(JSON.stringify(activityFromEvents(fx.rpcEvents, names, viewer))).not.toMatch(/[GC][A-Z2-7]{55}/);
    }
    expect(activityFromEvents(fx.rpcEvents, names, "GDETCPQERDA5KQP3I2EVGPI7GE7WGSJYPYZDGPUJSGFG5E7EOUXZNE4A").some((r) => r.detail.includes("MOBENT"))).toBe(false);
  });

  it("fuzz: malformed event lists never throw", () => {
    const junk: unknown[] = [null, undefined, 0, "x", {}, [], [null], [[]], [{ topic: "x" }], [{ topic: [1, 2, 3], value: "!!", ledgerClosedAt: "bad" }]];
    for (const j of junk) expect(() => activityFromEvents(j, names, MOBENT)).not.toThrow();
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    for (let i = 0; i < 300; i++) {
      const ev = { topic: [btoa(String.fromCharCode(...Array.from({ length: 12 }, () => Math.floor(rnd() * 256))))], value: "AAAA", ledgerClosedAt: new Date(1798791648000).toISOString() };
      expect(() => activityFromEvents([ev], names, STONED)).not.toThrow();
    }
  });

  it("client parser drops malformed rows and rows carrying addresses", () => {
    const rows = activityFromEvents(fx.rpcEvents, names, STONED);
    expect(parseLiveActivity(JSON.parse(JSON.stringify(rows))).length).toBe(rows.length);
    expect(parseLiveActivity([{ id: "a", timestamp: 5, title: "x", detail: STONED }])).toEqual([]);
    for (const j of [null, {}, "x", [null], [{ id: 1 }]]) expect(parseLiveActivity(j)).toEqual([]);
  });
});
