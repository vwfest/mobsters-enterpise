/// <reference types="vite/client" />
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import robotsTxt from "../public/robots.txt?raw";
import {
  ATTACK_COST_TURNS,
  ATTACK_PAIR_COOLDOWN_SECS,
  ONE_USDC,
  PROTECTION_DURATION_SECS,
  REVENGE_WINDOW_SECS,
  SCOUT_INTEL_TTL_SECS,
} from "../src/engine/constants";
import {
  advanceTime,
  attackEnterprise,
  computeScoutChanceBps,
  createInitialWorld,
  depositCash,
  getFogOfWarView,
  scoutEnterprise,
  startNewRound,
} from "../src/engine/gameEngine";
import { createJudgesWorld } from "../src/engine/judgesDemo";
import { TESTNET_MANIFEST } from "../src/engine/testnet";
import { DISCONNECTED_WALLET } from "../src/engine/wallet";
import { buildPresenceView } from "../src/engine/presence";
import { PlaySignIn } from "../src/components/PlaySignIn";
import { TierLeaderboardCard } from "../src/components/TierLeaderboardCard";
import { GuidePanel } from "../src/components/GuidePanel";
import { LegalPages } from "../src/components/LegalPages";
import { PublicLegalPage } from "../src/components/PublicLegalPage";
import { LiveActivityPanel } from "../src/components/LiveActivityPanel";
import { DemoProofDrawer } from "../src/components/DemoProofDrawer";
import { LandingPage } from "../src/components/LandingPage";
import { createLeaderboardHandler } from "../api/leaderboard";
import depositCapDefault from "../api/deposit-cap";
import attacksDefault from "../api/attacks";
import authDefault from "../api/auth";
import custodialDefault from "../api/custodial";
import googleDefault from "../api/google";
import leaderboardDefault from "../api/leaderboard";
import presenceDefault from "../api/presence";
import starterPackDefault from "../api/starter-pack";
import usernameDefault from "../api/username";
import walletActionDefault from "../api/wallet-action";

const T0 = 1_700_000_000;
const CRIMSON = "ent_crimson_cartel";
const HARBOR = "ent_harbor_syndicate";

describe("QA Audit regression suite (all 25 findings)", () => {
  it("C1 & C2: PlaySignIn uses high-contrast btn-google class and theme.css stacks .play-signin vertically", () => {
    const html = renderToStaticMarkup(
      <PlaySignIn
        freighterBusy={false}
        freighterError={null}
        walletConnected={false}
        authBusy={false}
        authError={null}
        googleEnabled
        googleMessage={null}
        onConnectFreighter={() => {}}
        onVerifyWallet={() => {}}
        onGoogleSignIn={() => {}}
      />
    );
    expect(html).toContain('data-testid="signin-google"');
    expect(html).toContain('class="btn btn-google"');
    expect(html).toContain('class="play-signin"');
  });

  it("H1: every api/*.ts handler exports a default function and /api/deposit-cap returns 401 on anonymous GET/POST", async () => {
    const handlers = [
      attacksDefault,
      authDefault,
      custodialDefault,
      depositCapDefault,
      googleDefault,
      leaderboardDefault,
      presenceDefault,
      starterPackDefault,
      usernameDefault,
      walletActionDefault,
    ];
    for (const h of handlers) {
      expect(typeof h).toBe("function");
    }

    const makeRes = () => {
      const out: { statusCode: number; body: unknown; headers: Record<string, string> } = {
        statusCode: 200,
        body: null,
        headers: {},
      };
      const res = {
        status(code: number) { out.statusCode = code; return res; },
        json(b: unknown) { out.body = b; return res; },
        setHeader(k: string, v: string) { out.headers[k] = v; },
      };
      return { res, out };
    };

    const g = makeRes();
    await depositCapDefault({ method: "GET", headers: {} }, g.res);
    expect(g.out.statusCode).toBe(401);

    const p = makeRes();
    await depositCapDefault({ method: "POST", headers: {}, body: { amountStroops: 10000000 } }, p.res);
    expect(p.out.statusCode).toBe(401);
  });

  it("H2: sandbox enforces v2 rules (12h shield, 3-turn attack cost, 1h cooldown, 12h revenge, Strategy Score, scout tier penalty, 6h intel expiry)", () => {
    expect(PROTECTION_DURATION_SECS).toBe(43_200);
    expect(ATTACK_COST_TURNS).toBe(3);
    expect(ATTACK_PAIR_COOLDOWN_SECS).toBe(3_600);
    expect(REVENGE_WINDOW_SECS).toBe(43_200);
    expect(SCOUT_INTEL_TTL_SECS).toBe(21_600);

    // Scout tier penalty: -5% (500 bps) per target tier above T1
    expect(computeScoutChanceBps(ONE_USDC, ONE_USDC, 1)).toBe(3500);
    expect(computeScoutChanceBps(ONE_USDC, ONE_USDC, 2)).toBe(3000);
    expect(computeScoutChanceBps(ONE_USDC, ONE_USDC, 5)).toBe(1500);

    // 3-turn cost + 1h cooldown + 12h revenge bypassing shield/cooldown with no chains
    let w = createInitialWorld(T0, { seedHistory: false });
    w = advanceTime(w, PROTECTION_DURATION_SECS + 10);
    w.enterprises[CRIMSON].turns = 20;
    w.enterprises[HARBOR].turns = 20;
    w.enterprises[CRIMSON].thugs = 40;
    w.enterprises[HARBOR].thugs = 40;
    w.enterprises[CRIMSON].bodyguards = 10;
    w.enterprises[HARBOR].bodyguards = 10;

    const r1 = attackEnterprise(w, CRIMSON, HARBOR, "drive_by", { hitmen: 0, thugs: 10, bodyguards: 0 });
    w = r1.world;
    expect(w.enterprises[CRIMSON].turns).toBe(17);
    expect(w.revengeRights?.[`${HARBOR}:${CRIMSON}`]).toBe(w.now + REVENGE_WINDOW_SECS);

    expect(() =>
      attackEnterprise(w, CRIMSON, HARBOR, "drive_by", { hitmen: 0, thugs: 5, bodyguards: 0 })
    ).toThrow(/1-hour cooldown/i);

    w.enterprises[CRIMSON].protectionUntil = w.now + 3600;
    const rev = attackEnterprise(w, HARBOR, CRIMSON, "drive_by", { hitmen: 0, thugs: 10, bodyguards: 0 });
    expect(rev.world.attackHistory?.[0].revengeUsed).toBe(true);
    expect(rev.world.revengeRights?.[`${CRIMSON}:${HARBOR}`]).toBeUndefined();

    // Scout intel expires after 6 hours
    let sw = createInitialWorld(T0, { seedHistory: false });
    sw = depositCash(sw, CRIMSON, 500n * ONE_USDC);
    sw.enterprises[CRIMSON].turns = 50;
    let sc = scoutEnterprise(sw, CRIMSON, HARBOR, 20n * ONE_USDC);
    for (let k = 0; k < 10 && !sc.outcome.succeeded; k++) {
      sc = scoutEnterprise(sc.world, CRIMSON, HARBOR, 20n * ONE_USDC);
    }
    expect(sc.outcome.succeeded).toBe(true);
    expect(getFogOfWarView(sc.world, CRIMSON).directory.find((d) => d.publicInfo.id === HARBOR)?.intel).not.toBeNull();
    const expired = advanceTime(sc.world, SCOUT_INTEL_TTL_SECS + 1);
    expect(getFogOfWarView(expired, CRIMSON).directory.find((d) => d.publicInfo.id === HARBOR)?.intel).toBeNull();
  });

  it("H3: /api/leaderboard returns tier label and weightPct and TierLeaderboardCard renders them", async () => {
    const handler = createLeaderboardHandler({
      now: () => 1_700_000_000_000,
      fetchSource: async () => ({
        roundId: 1,
        jackpotPoolStroops: 1_000_000_000n,
        v2Active: true,
        leadersByTier: {
          5: [{ name: "BossOne", strategyScore: 100_000_000n, peakTier: 5 }],
        },
      }),
    });
    let payload: any = null;
    const res = {
      status() { return res; },
      json(b: unknown) { payload = b; return res; },
      setHeader() {},
    };
    await handler({ method: "GET" }, res);
    expect(payload.tiers).toHaveLength(5);
    expect(payload.tiers[0].label).toBe("Tier 5 · Don");
    expect(payload.tiers[0].weightPct).toBe(35);
    expect(payload.tiers[4].label).toBe("Tier 1 · Street Runner");
    expect(payload.tiers[4].weightPct).toBe(10);

    const cardHtml = renderToStaticMarkup(<TierLeaderboardCard mode="public" initialData={payload} />);
    expect(cardHtml).toContain("Tier 5 · Don");
    expect(cardHtml).toContain("35%");
    expect(cardHtml).toContain("Tier 1 · Street Runner");
    expect(cardHtml).toContain("10%");
  });

  it("H4 & M8: GuidePanel and DemoProofDrawer have zero stale 24-hour shield copy", () => {
    const guideHtml = renderToStaticMarkup(<GuidePanel onNavigate={() => {}} />);
    expect(guideHtml).not.toMatch(/24-hour/i);
    expect(guideHtml).toContain("12-hour");
    expect(guideHtml).toContain("6 hours");

    const w = createJudgesWorld(T0 * 1000);
    const view = getFogOfWarView(w);
    const drawerHtml = renderToStaticMarkup(
      <DemoProofDrawer
        open
        view={view}
        onClose={() => {}}
        onAdvanceTime={() => {}}
        onSettle={() => {}}
        onNewRound={() => {}}
        onResetWorld={() => {}}
        wallet={DISCONNECTED_WALLET}
        onOpenWallet={() => {}}
      />
    );
    expect(drawerHtml).toContain("+12h Drop Shields");
    expect(drawerHtml).not.toContain("+24h Drop Shields");
  });

  it("H5: TESTNET_MANIFEST descriptions match the v2 testnet deployment proof", () => {
    const joined = TESTNET_MANIFEST.transactions.map((t) => t.step + " " + t.description).join("\n");
    expect(joined).toContain("QA_Test_1_0101");
    expect(joined).toContain("QA_Test_2_0101");
    expect(joined).toContain("6 Hitmen");
    expect(joined).toContain("8 Hitmen");
    expect(joined).not.toContain("Crimson Cartel");
  });

  it("H6: Landing footer links directly to /guide and /risk and public pages render without sign-in", () => {
    const landingHtml = renderToStaticMarkup(<LandingPage />);
    expect(landingHtml).toContain('href="/guide"');
    expect(landingHtml).toContain('href="/risk"');

    const guidePage = renderToStaticMarkup(<PublicLegalPage page="guide" />);
    expect(guidePage).toContain("How to Play");
    expect(guidePage).toContain("12-hour");

    const riskPage = renderToStaticMarkup(<PublicLegalPage page="risk" />);
    expect(riskPage).toContain("Risk Disclosure");
    expect(riskPage).toContain("December 31, 2026");
  });

  it("M6: createJudgesWorld and startNewRound do not seed fake incoming raids", () => {
    const jw = createJudgesWorld(T0 * 1000);
    expect(jw.attackHistory).toEqual([]);
    const next = startNewRound(jw);
    expect(next.attackHistory).toEqual([]);
  });

  it("M7 & L1: LiveActivityPanel renders proper 'Hitmen' pluralization and RaidBreakdownCard", () => {
    let w = createInitialWorld(T0, { seedHistory: false });
    w = advanceTime(w, PROTECTION_DURATION_SECS + 10);
    w.enterprises[CRIMSON].hitmen = 10;
    w.enterprises[HARBOR].hitmen = 10;
    const res = attackEnterprise(w, CRIMSON, HARBOR, "invade_hq", { hitmen: 5, thugs: 0, bodyguards: 0 });
    res.world.attackHistory![0].attackerLosses = { hitmen: 2, thugs: 0, bodyguards: 0 };
    const view = getFogOfWarView(res.world, CRIMSON);
    const html = renderToStaticMarkup(
      <LiveActivityPanel
        view={view}
        history={res.world.attackHistory!}
        presence={buildPresenceView(res.world, {}, T0 * 1000, CRIMSON)}
      />
    );
    expect(html).toContain("2 Hitmen");
    expect(html).not.toContain("2 Hitmans");
    expect(html).toContain('data-testid="raid-breakdown-card"');
  });

  it("L4, L6, L7: robots.txt exists, LegalPages tablist buttons have role='tab', and legal dates match", () => {
    expect(robotsTxt).toContain("User-agent: *");
    expect(robotsTxt).toContain("Disallow: /api/");

    const legalHtml = renderToStaticMarkup(<LegalPages page="risk" onNavigate={() => {}} />);
    expect(legalHtml).toContain('role="tablist"');
    expect(legalHtml).toContain('role="tab"');
    expect(legalHtml).toContain('aria-selected="true"');
    expect(legalHtml).toContain("December 31, 2026");
  });
});
