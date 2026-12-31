import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import {
  TIER_JACKPOT_WEIGHTS,
  DEV_FEE_BPS,
  PLAYER_JACKPOT_BPS,
  BPS_DENOMINATOR,
  V2_SCOUT_INTEL_TTL_SECS,
  V2_REVENGE_WINDOW_SECS,
  computeTierPrizes,
  sanitizeSyndicateName,
  isScoutIntelExpired,
  isRevengeActive,
  formatRaidBreakdown,
  formatStrategyScore,
  type LeaderboardPayload,
} from "../src/engine/v2Rules";
import { createLeaderboardHandler } from "../api/leaderboard";
import { TierLeaderboardCard } from "../src/components/TierLeaderboardCard";
import { RaidBreakdownCard } from "../src/components/RaidBreakdownCard";
import { FinalShieldsBanner } from "../src/components/FinalShieldsBanner";
import { PlaySignIn } from "../src/components/PlaySignIn";
import { LandingPage } from "../src/components/LandingPage";
import { ONE_USDC } from "../src/engine/constants";

function makeMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    json(data: unknown) {
      body = data;
    },
    end(data?: string) {
      body = data;
    },
  };
  return { res: res as any, getStatus: () => statusCode, getHeaders: () => headers, getBody: () => body };
}

describe("v2 Jackpot & Strategy Score rules", () => {
  it("tier weights sum to exactly 100% and split the 90% player share accurately", () => {
    expect(DEV_FEE_BPS + PLAYER_JACKPOT_BPS).toBe(BPS_DENOMINATOR);
    const weightSum = TIER_JACKPOT_WEIGHTS.reduce((acc, t) => acc + t.weightBps, 0);
    expect(weightSum).toBe(10_000);
    expect(TIER_JACKPOT_WEIGHTS.map((t) => t.weightPct)).toEqual([35, 25, 18, 12, 10]);

    const rows = computeTierPrizes(1_000n * ONE_USDC);
    // 90% of 1000 = 900 USDC -> T5 315, T4 225, T3 162, T2 108, T1 90
    expect(rows.map((r) => BigInt(r.estimatedPrizeStroops))).toEqual([
      315n * ONE_USDC,
      225n * ONE_USDC,
      162n * ONE_USDC,
      108n * ONE_USDC,
      90n * ONE_USDC,
    ]);
  });

  it("enforces exact 6-hour scout intel expiry boundaries (21,599s valid, 21,600s expired)", () => {
    const t0 = 1_700_000_000;
    expect(V2_SCOUT_INTEL_TTL_SECS).toBe(21_600);
    expect(isScoutIntelExpired(t0, t0 + 21_599)).toBe(false);
    expect(isScoutIntelExpired(t0, t0 + 21_600)).toBe(true);
    expect(isScoutIntelExpired(t0, t0 + 30_000)).toBe(true);
  });

  it("enforces exact 12-hour revenge window boundaries (43,199s active, 43,200s expired)", () => {
    const t0 = 1_700_000_000;
    const expires = t0 + V2_REVENGE_WINDOW_SECS;
    expect(V2_REVENGE_WINDOW_SECS).toBe(43_200);
    expect(isRevengeActive(expires, t0 + 43_199)).toBe(true);
    expect(isRevengeActive(expires, t0 + 43_200)).toBe(false);
  });

  it("sanitizes unsafe XSS syndicate names cleanly", () => {
    expect(sanitizeSyndicateName('<script>alert(1)</script>Capo')).toBe("alert(1)Capo");
    expect(sanitizeSyndicateName('<b>"Don" & Co</b>')).toBe("Don Co");
    expect(sanitizeSyndicateName("   ")).toBe("Unknown Syndicate");
  });
});

describe("/api/leaderboard endpoint (cache, rate limit, XSS, zero wallet leaks)", () => {
  it("caches responses for 45s, strips wallet addresses & internal IDs, sanitizes XSS, and rate limits public traffic", async () => {
    let nowMs = 1_700_000_000_000;
    const fetchSource = vi.fn(async () => ({
      roundId: 2,
      jackpotPoolStroops: 1_000n * ONE_USDC,
      v2Active: true,
      leadersByTier: {
        5: [
          {
            name: '<img src=x onerror=alert(1)>Velvet',
            strategyScore: 250n * ONE_USDC,
            peakTier: 5,
            owner: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
          },
        ],
      },
    }));

    const handler = createLeaderboardHandler({ fetchSource, now: () => nowMs });
    const req = { method: "GET", headers: { "x-forwarded-for": "203.0.113.5" } } as any;

    // First call fetches from source
    const r1 = makeMockRes();
    await handler(req, r1.res);
    expect(r1.getStatus()).toBe(200);
    expect(fetchSource).toHaveBeenCalledTimes(1);
    const body1 = r1.getBody() as LeaderboardPayload;
    expect(body1.roundId).toBe(2);
    expect(body1.tiers[0].leaders[0].name).toBe("Velvet");
    const serialized = JSON.stringify(body1);
    expect(serialized).not.toContain("GAAAA");
    expect(serialized).not.toContain("owner");
    expect(serialized).not.toContain("rivalId");
    expect(serialized).not.toContain("<img");
    expect(r1.getHeaders()["cache-control"]).toContain("s-maxage=45");

    // Second call within 45s hits cache (no extra RPC call!)
    nowMs += 30_000;
    const r2 = makeMockRes();
    await handler(req, r2.res);
    expect(r2.getStatus()).toBe(200);
    expect(fetchSource).toHaveBeenCalledTimes(1);

    // After 45s cache expires and refreshes
    nowMs += 20_000;
    const r3 = makeMockRes();
    await handler(req, r3.res);
    expect(r3.getStatus()).toBe(200);
    expect(fetchSource).toHaveBeenCalledTimes(2);

    // Exceeding 30 req/min rate limit returns 429
    let got429 = false;
    for (let i = 0; i < 35; i++) {
      const rx = makeMockRes();
      await handler(req, rx.res);
      if (rx.getStatus() === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);
  });
});

describe("v2 UI components (SSR smoke, public leaderboard, final-24h banner, raid breakdown)", () => {
  it("renders TierLeaderboardCard with all 5 tiers, weights, prizes, XSS-safe names, and Claim Jackpot button when eligible", () => {
    const payload: LeaderboardPayload = {
      roundId: 1,
      jackpotPoolStroops: (1_000n * ONE_USDC).toString(),
      devFeeBps: 1_000,
      playerShareBps: 9_000,
      updatedAt: 1_700_000_000,
      v2Active: true,
      tiers: computeTierPrizes(1_000n * ONE_USDC).map((t) =>
        t.tier === 5
          ? { ...t, leaders: [{ name: "<script>bad</script>Boss", strategyScore: (150n * ONE_USDC).toString(), peakTier: 5 }] }
          : t
      ),
    };

    const html = renderToStaticMarkup(
      React.createElement(TierLeaderboardCard, {
        mode: "player",
        initialData: payload,
        roundEnded: true,
        canClaimJackpot: true,
        onClaimJackpot: () => {},
      })
    );
    expect(html).toContain("Tier 5 · Don");
    expect(html).toContain("35%");
    expect(html).toContain("$315.00");
    expect(html).toContain("Claim Jackpot");
    expect(html).not.toContain("<script>");
  });

  it("renders public read-only leaderboard on signed-out /play sign-in page and landing page", () => {
    const signInHtml = renderToStaticMarkup(
      React.createElement(PlaySignIn, {
        freighterBusy: false,
        freighterError: null,
        walletConnected: false,
        authBusy: false,
        authError: null,
        googleEnabled: true,
        googleMessage: null,
        onConnectFreighter: () => {},
        onVerifyWallet: () => {},
        onGoogleSignIn: () => {},
      })
    );
    expect(signInHtml).toContain("public-tier-leaderboard");

    const landingHtml = renderToStaticMarkup(React.createElement(LandingPage));
    expect(landingHtml).toContain("public-tier-leaderboard");
  });

  it("renders FinalShieldsBanner with protection-off message and countdown in final 24h", () => {
    const html = renderToStaticMarkup(
      React.createElement(FinalShieldsBanner, {
        view: {
          now: 1_700_200_000,
          roundEnd: 1_700_259_200,
          wallClockOffset: 0,
          finalShieldsDown: true,
        },
      })
    );
    expect(html).toContain("protection is off for everyone");
    expect(html).toContain("Round ends in");
  });

  it("renders RaidBreakdownCard with Strategy Score delta, USDC delta, crew losses on both sides, and Revenge countdown", () => {
    const summary = formatRaidBreakdown({
      attackerWon: true,
      viewerRole: "defender",
      cashStolenStroops: 15n * ONE_USDC,
      attackerScoreDelta: 115n * ONE_USDC,
      defenderScoreDelta: 0n,
      attackerLosses: { hitmen: 2, thugs: 3, bodyguards: 0 },
      defenderLosses: { hitmen: 0, thugs: 1, bodyguards: 2 },
      revengeGrantedUntil: 1_700_043_200,
      nowSec: 1_700_000_000,
    });
    expect(summary.usdcDeltaLabel).toBe("-$15.00");
    expect(summary.attackerCrewLost).toBe(5);
    expect(summary.defenderCrewLost).toBe(3);
    expect(summary.revengeActive).toBe(true);

    const html = renderToStaticMarkup(
      React.createElement(RaidBreakdownCard, {
        opponentName: "Iron Crew",
        raid: {
          attackerWon: true,
          viewerRole: "defender",
          cashStolenStroops: 15n * ONE_USDC,
          attackerScoreDelta: 115n * ONE_USDC,
          defenderScoreDelta: 0n,
          attackerLosses: { hitmen: 2, thugs: 3, bodyguards: 0 },
          defenderLosses: { hitmen: 0, thugs: 1, bodyguards: 2 },
          revengeGrantedUntil: 1_700_043_200,
          nowSec: 1_700_000_000,
        },
        onRevenge: () => {},
      })
    );
    expect(html).toContain("-$15.00");
    expect(html).toContain("Attacker lost: 5");
    expect(html).toContain("Defender lost: 3");
    expect(html).toContain("Revenge ready");
    expect(html).toContain("raid-feed-revenge-btn");
  });

  it("W-1: ignores spoofed X-Forwarded-For when x-vercel-forwarded-for is set and never caches RPC error fallbacks", async () => {
    const makeRes = () => {
      let status = 200;
      const headers: Record<string, string> = {};
      let body: any = null;
      const res: any = {
        get statusCode() { return status; },
        set statusCode(v: number) { status = v; },
        setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
        status: (code: number) => { status = code; return res; },
        json: (b: unknown) => { body = b; return res; },
        end: (raw?: string) => { if (raw) body = JSON.parse(raw); return res; },
      };
      return { res, getStatus: () => status, headers, getBody: () => body };
    };
    const handler = createLeaderboardHandler({
      fetchSource: async () => {
        throw new Error("RPC timeout");
      },
      now: () => 1_700_000_000_000,
    });

    const m1 = makeRes();
    await handler(
      {
        method: "GET",
        headers: { "x-vercel-forwarded-for": "203.0.113.9", "x-forwarded-for": "1.1.1.1" },
      } as any,
      m1.res
    );
    expect(m1.getStatus()).toBe(200);
    expect(m1.headers["cache-control"]).toBe("no-store");
    expect(m1.getBody().v2Active).toBe(false);

    let hit429 = false;
    for (let i = 0; i < 35; i++) {
      const m = makeRes();
      await handler(
        {
          method: "GET",
          headers: {
            "x-vercel-forwarded-for": "203.0.113.9",
            "x-forwarded-for": `10.0.0.${i}`,
          },
        } as any,
        m.res
      );
      if (m.getStatus() === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });

  it("W-2: scrubs full and truncated Stellar/EVM wallet addresses BEFORE 32-char name truncation", async () => {
    const makeRes = () => {
      let status = 200;
      const headers: Record<string, string> = {};
      let body: any = null;
      const res: any = {
        get statusCode() { return status; },
        set statusCode(v: number) { status = v; },
        setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
        status: (code: number) => { status = code; return res; },
        json: (b: unknown) => { body = b; return res; },
        end: (raw?: string) => { if (raw) body = JSON.parse(raw); return res; },
      };
      return { res, getStatus: () => status, headers, getBody: () => body };
    };
    const fullAddr = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    const handler = createLeaderboardHandler({
      fetchSource: async () => ({
        roundId: 2,
        jackpotPoolStroops: 100n * ONE_USDC,
        v2Active: true,
        leadersByTier: {
          5: [{ name: fullAddr, strategyScore: 10n * ONE_USDC, peakTier: 5, owner: fullAddr }],
          4: [{ name: "0x4C29d58Ab6f62aE5F8037EF820a2557A8B130123", strategyScore: 5n * ONE_USDC, peakTier: 4 }],
        },
      }),
      now: () => 1_700_000_000_000,
    });
    const m = makeRes();
    await handler(
      { method: "GET", headers: { "x-vercel-forwarded-for": "198.51.100.7" } } as any,
      m.res
    );
    const payload = m.getBody();
    const jsonText = JSON.stringify(payload);
    expect(jsonText).not.toContain("GAAZI4TCR3TY5OJHCTJC");
    expect(jsonText).not.toContain("0x4C29d58Ab6f62aE5");
    expect(payload.tiers[0].leaders[0].name).toBe("[redacted]");
    expect(payload.tiers[1].leaders[0].name).toBe("[redacted]");
  });

  it("W-3: formats sub-1.00 negative Strategy Scores with minus sign and handles malformed BigInt safely", () => {
    expect(formatStrategyScore(-5_000_000n)).toBe("-0.50 pts");
    expect(formatStrategyScore("not-a-number")).toBe("0.00 pts");
    const html = renderToStaticMarkup(
      React.createElement(TierLeaderboardCard, {
        mode: "public",
        initialData: {
          roundId: 1,
          jackpotPoolStroops: "corrupted",
          devFeeBps: 1000,
          playerShareBps: 9000,
          updatedAt: 1_700_000_000,
          v2Active: true,
          tiers: [
            { tier: 5, label: "Tier 5 · Don", weightBps: 3500, weightPct: 35, estimatedPrizeStroops: "bad", leaders: [] },
          ],
        },
      })
    );
    expect(html).toContain("$0.00");
  });
});
