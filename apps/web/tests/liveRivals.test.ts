import { describe, expect, it } from "vitest";
import { applyLiveRivals, parseLiveRivals } from "../src/engine/liveRivals";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";

const rival = (over: Record<string, unknown> = {}) => ({
  id: "r_" + "0".repeat(22), name: "Velvet Syndicate", rankTier: 2, protectionUntil: 1_800_100_000,
  wins: 1, losses: 0, settled: false, shielded: true, ...over,
});

describe("live rivals", () => {
  it("accepts zero rivals and many rivals without addresses", () => {
    expect(parseLiveRivals([])).toEqual([]);
    const many = Array.from({ length: 80 }, (_, i) => rival({ id: "r_" + String(i + 1).padStart(22, "0"), name: "Syndicate " + i }));
    expect(parseLiveRivals(many)).toHaveLength(80);
  });

  it("rejects malformed rivals and anything carrying an address", () => {
    expect(parseLiveRivals(null)).toBeNull();
    expect(parseLiveRivals([rival({ id: "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG" })])).toBeNull();
    expect(parseLiveRivals([rival({ owner: "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG" })])).toBeNull();
    expect(parseLiveRivals([rival({ name: "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG" })])).toBeNull();
    expect(parseLiveRivals([rival({ rankTier: 9 })])).toBeNull();
  });

  it("replaces the practice directory and keeps shield state, including no rivals", () => {
    const view = getFogOfWarView(createInitialWorld(1_800_000_000));
    expect(view.directory.some((d) => !d.isSelf)).toBe(true);
    const empty = applyLiveRivals(view, []);
    expect(empty.directory).toEqual([]);
    const loading = applyLiveRivals(view, null);
    expect(loading.directory).toEqual([]);
    const shielded = applyLiveRivals(view, parseLiveRivals([rival({ shielded: true })]));
    expect(shielded.directory[0].publicInfo.name).toBe("Velvet Syndicate");
    expect(shielded.directory[0].protectionActive).toBe(true);
    const down = applyLiveRivals(view, parseLiveRivals([rival({ shielded: false })]));
    expect(down.directory[0].protectionActive).toBe(false);
    expect(JSON.stringify(shielded.directory)).not.toMatch(/G[A-Z2-7]{55}/);
  });
});
