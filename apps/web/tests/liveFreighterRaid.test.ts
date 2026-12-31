// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("live Freighter raids", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  it("does not run the practice raid for a live Freighter player", () => {
    const start = app.indexOf("onAttack={(targetId: string, method: AttackMethod, force: UnitForce)");
    const block = app.slice(start, start + 6000);
    const guard = block.indexOf("liveDisplayRef.current && liveReadyRef.current");
    const sim = block.indexOf("attackEnterprise(");
    expect(guard).toBeGreaterThan(-1);
    expect(sim).toBeGreaterThan(guard);
    expect(block).toContain('walletAction("attack"');
    expect(block).not.toContain("coming soon");
    expect(block.slice(guard, sim)).toContain("return;");
  });
  it("still sends Google custodial raids through the server before skipping the practice engine", () => {
    const start = app.indexOf("onAttack={(targetId: string, method: AttackMethod, force: UnitForce)");
    const block = app.slice(start, start + 6000);
    expect(block.indexOf('custodialGate("attack"')).toBeLessThan(block.indexOf("liveDisplayRef.current && !liveReadyRef.current"));
    expect(block).toContain("defender_id");
  });
});
