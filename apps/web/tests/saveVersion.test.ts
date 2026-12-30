import { describe, expect, it } from "vitest";
import { migratePlaySaves, SAVE_VERSION, SAVE_VERSION_KEY } from "../src/engine/saveVersion";

class Mem {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

function oldSave() {
  const s = new Mem();
  s.setItem("mobsters_enterpise_world_v1", JSON.stringify({ attackHistory: [{ id: "old" }], enterprises: { a: { name: "WarGames" } } }));
  s.setItem("mobsters_enterpise_presence_v1", "{}");
  s.setItem("mobsters_enterpise_raid_alerts_v1_play:a", "[]");
  s.setItem("mobsters_enterpise_deposit_cap_v1", "{}");
  s.setItem("mobsters_enterpise_wallet_profile_v1", "{}");
  s.setItem("mobsters_enterpise_terms_v1", "accepted");
  s.setItem("mobsters_enterpise_wallet_v1", "wallet");
  s.setItem("mobsters_enterpise_judges_world_v1", "judges-world");
  s.setItem("mobsters_enterpise_judges_checklist_v1", "judges-list");
  s.setItem("mobsters_enterpise_raid_alerts_v1_judges:a", "judges-alerts");
  return s;
}

describe("versioned save migration", () => {
  it("wipes an old /play save but keeps terms, wallet session and judges storage", () => {
    const s = oldSave();
    expect(migratePlaySaves(s as unknown as Storage, "/play")).toBe("reset");
    expect(s.getItem("mobsters_enterpise_world_v1")).toBeNull();
    expect(s.getItem("mobsters_enterpise_presence_v1")).toBeNull();
    expect(s.getItem("mobsters_enterpise_raid_alerts_v1_play:a")).toBeNull();
    expect(s.getItem("mobsters_enterpise_deposit_cap_v1")).toBeNull();
    expect(s.getItem("mobsters_enterpise_wallet_profile_v1")).toBeNull();
    expect(s.getItem("mobsters_enterpise_terms_v1")).toBe("accepted");
    expect(s.getItem("mobsters_enterpise_wallet_v1")).toBe("wallet");
    expect(s.getItem("mobsters_enterpise_judges_world_v1")).toBe("judges-world");
    expect(s.getItem("mobsters_enterpise_judges_checklist_v1")).toBe("judges-list");
    expect(s.getItem("mobsters_enterpise_raid_alerts_v1_judges:a")).toBe("judges-alerts");
    expect(s.getItem(SAVE_VERSION_KEY)).toBe(SAVE_VERSION);
    expect(SAVE_VERSION).toContain("CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA");
  });

  it("keeps a save written for the current contract", () => {
    const s = oldSave();
    migratePlaySaves(s as unknown as Storage, "/play");
    s.setItem("mobsters_enterpise_world_v1", "fresh");
    expect(migratePlaySaves(s as unknown as Storage, "/play")).toBe("kept");
    expect(s.getItem("mobsters_enterpise_world_v1")).toBe("fresh");
  });

  it("resets again when the stored version is from another contract", () => {
    const s = oldSave();
    s.setItem(SAVE_VERSION_KEY, "contract:COLDCONTRACT");
    expect(migratePlaySaves(s as unknown as Storage, "/")).toBe("reset");
    expect(s.getItem("mobsters_enterpise_world_v1")).toBeNull();
  });

  it("never touches storage on /judges", () => {
    const s = oldSave();
    const before = JSON.stringify([...s.m.entries()]);
    expect(migratePlaySaves(s as unknown as Storage, "/judges")).toBe("skipped");
    expect(migratePlaySaves(s as unknown as Storage, "/judges/")).toBe("skipped");
    expect(JSON.stringify([...s.m.entries()])).toBe(before);
  });
});
