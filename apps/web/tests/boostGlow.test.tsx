import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { PROTECTION_DURATION_SECS } from "../src/engine/constants";
import { advanceTime, claimBounty, createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";
import { BoostName } from "../src/components/BoostName";

const crimson = "ent_crimson_cartel";
const harbor = "ent_harbor_syndicate";

describe("boost glow", () => {
  it("glows only while a boost is active and clears at expiry on the ticking clock", () => {
    let w = createInitialWorld(1_000_000);
    w = advanceTime(w, PROTECTION_DURATION_SECS + 10);
    const render = (world: typeof w) =>
      renderToStaticMarkup(React.createElement(BoostName, { view: getFogOfWarView(world, harbor), id: crimson, name: "Crimson Cartel" }));
    expect(render(w)).not.toContain("boost-glow");
    w = claimBounty(w, crimson, "attack_boost");
    const pub = getFogOfWarView(w, harbor).directory.find((d) => d.publicInfo.id === crimson)!.publicInfo;
    expect(pub.attackBoostUntil).toBe(w.now + 300);
    expect(render(w)).toContain("boost-glow atk");
    w = advanceTime(w, 299);
    expect(render(w)).toContain("boost-glow atk");
    w = claimBounty(w, crimson, "defense_boost");
    expect(render(w)).toContain("boost-glow both");
    w = advanceTime(w, 1);
    expect(render(w)).toContain("boost-glow def");
    w = advanceTime(w, 299);
    expect(render(w)).not.toContain("boost-glow");
  });
});
