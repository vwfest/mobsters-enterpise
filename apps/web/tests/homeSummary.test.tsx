import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeJackpot, HomeStats, HomeSummary } from "../src/components/HomeSummary";
import { BOT_THIEF_DISGUISED_NAME, formatUsdc, ONE_USDC, RANK_TIER_SPECS } from "../src/engine/constants";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";
import { createJudgesWorld } from "../src/engine/judgesDemo";

describe("home jackpot", () => {
  it.each([
    ["play", () => createInitialWorld()],
    ["judges", () => createJudgesWorld()],
  ] as const)("shows the live bounty pool and Bot Thief pot in %s without exposing identity", (_mode, make) => {
    const w = make();
    w.bountyPool = 1234n * ONE_USDC;
    const bot = w.enterprises[w.botThiefId];
    bot.cash = 87n * ONE_USDC;
    const view = getFogOfWarView(w);
    const html = renderToStaticMarkup(<HomeJackpot view={view} />);
    expect(html).toContain("Bounty Pool");
    expect(html).toContain(formatUsdc(w.bountyPool));
    expect(html).toContain("Bot Thief Stash");
    expect(html).toContain("$87.00");
    expect(html).toContain("Test USDC");
    expect(html).not.toContain(bot.id);
    expect(html).not.toContain(bot.name);
    expect(html).not.toContain(BOT_THIEF_DISGUISED_NAME);
    expect(view.botThiefStash).toBe(bot.cash);
    for (const d of view.directory) {
      expect(Object.keys(d.publicInfo)).not.toContain("isPlayable");
      expect(Object.keys(d.publicInfo)).not.toContain("cash");
      if (!d.isSelf) expect(d.intel).toBeNull();
    }

    bot.cash = 0n;
    w.bountyPool = 0n;
    const empty = renderToStaticMarkup(<HomeSummary view={getFogOfWarView(w)} />);
    expect(empty).not.toContain("$87.00");
    expect(empty.match(/\$0\.00/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe("home stats strip", () => {
  it("shows the active player's existing stats", () => {
    const w = createJudgesWorld();
    const ent = w.enterprises[w.activeProfileId];
    ent.turns = 321;
    ent.lockedCash = 7n * ONE_USDC;
    ent.wins = 9;
    const view = getFogOfWarView(w);
    const html = renderToStaticMarkup(<HomeStats view={view} />);
    expect(html).toContain("321/1,500");
    expect(html).toContain(formatUsdc(view.myUnlockedCash));
    expect(html).toContain("$7.00");
    expect(html).toContain('<dt>Defense</dt><dd class="emerald">' + view.myDefensePower.toLocaleString("en-US") + "</dd>");
    expect(html).toContain('<dt>Kill Points</dt><dd class="crimson">9</dd>');
    expect(html).toContain(RANK_TIER_SPECS[view.myRankTier].shortLabel);
  });
});
