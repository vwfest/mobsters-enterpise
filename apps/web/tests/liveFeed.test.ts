import { describe, expect, it } from "vitest";
import { attacksFromEvents, parseAttackEvent } from "../api/_lib/attackFeed";
import { parseLiveFeed } from "../src/engine/liveFeed";

describe("live attack feed", () => {
  it("returns an empty feed for no events or malformed events", () => {
    expect(attacksFromEvents(null, new Map())).toEqual([]);
    expect(attacksFromEvents([], new Map())).toEqual([]);
    expect(attacksFromEvents([null, {}, { topic: "bad" }, { topic: [], value: "%%%" }], new Map())).toEqual([]);
    expect(parseAttackEvent("nope", new Map())).toBeNull();
    expect(parseLiveFeed(null)).toEqual([]);
    expect(parseLiveFeed([{ id: "x" }])).toEqual([]);
  });

  it("drops feed rows that contain a Stellar address and sorts newest first", () => {
    const rows = parseLiveFeed([
      { id: "a", timestamp: 10, attackerName: "Alpha", defenderName: "Beta", method: "hack", attackerWon: true, cashStolen: "100" },
      { id: "b", timestamp: 30, attackerName: "Gamma", defenderName: "Delta", method: "driveby", attackerWon: false, cashStolen: "0" },
      { id: "c", timestamp: 20, attackerName: "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG", defenderName: "Beta", method: "hack", attackerWon: true, cashStolen: "1" },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["b", "a"]);
    expect(rows.map((r) => r.attackerName + r.defenderName).join(" ")).not.toMatch(/G[A-Z2-7]{55}/);
  });
});
