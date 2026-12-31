import React from "react";
import { RoundHeader } from "./RoundHeader";
import { formatUsdc, MAX_TURNS, RANK_TIER_SPECS } from "../engine/constants";
import { formatCooldown, type FogOfWarView } from "../engine/gameEngine";
import { formatStrategyScore } from "../engine/v2Rules";

export const HomeJackpot: React.FC<{ view: FogOfWarView; pending?: boolean }> = ({ view, pending }) => (
  <section className="home-jackpot" aria-label="City jackpots" data-testid="home-jackpot">
    <div className="home-jackpot-main">
      <span className="home-kicker">Bounty Pool</span>
      <strong className="home-jackpot-value" data-testid="home-bounty-pool">{pending ? "—" : formatUsdc(view.bountyPool)}</strong>
      <span className="home-currency">Test USDC</span>
    </div>
    <div className="home-jackpot-stash">
      <span className="home-kicker">Bot Thief Stash</span>
      <strong className="home-stash-value" data-testid="home-thief-stash">{pending ? "—" : formatUsdc(view.botThiefStash)}</strong>
      <span className="home-currency">Test USDC · Hidden among rivals</span>
    </div>
  </section>
);

export const HomeStats: React.FC<{ view: FogOfWarView; pending?: boolean }> = ({ view, pending }) => {
  const ent = view.myEnterprise;
  const rank = RANK_TIER_SPECS[view.myRankTier];
  const stats = [
    { label: "Turns", value: pending ? "—" : ent.turns.toLocaleString("en-US") + "/" + MAX_TURNS.toLocaleString("en-US"), title: "Available turns", tone: "gold" },
    { label: "Cash on Hand", value: pending ? "—" : formatUsdc(view.myUnlockedCash), title: "Unlocked test USDC", tone: "emerald" },
    { label: "Locked Cash", value: pending ? "—" : formatUsdc(ent.lockedCash), title: "Total vault: " + formatUsdc(ent.cash) + " test USDC", tone: "gold" },
    { label: "Defense", value: pending ? "—" : view.myDefensePower.toLocaleString("en-US"), title: "Your defense power", tone: "emerald" },
    { label: "Strategy Score", value: pending ? "—" : formatStrategyScore(view.myStrategyScore ?? 0n), title: "Net raid loot + power-weighted combat bonuses (spending earns 0)", tone: "crimson" },
    { label: "Rank", value: pending ? "—" : rank.shortLabel, title: "Tier " + rank.tier + " · " + rank.name, tone: "gold" },
  ];
  return (
    <dl className="home-stats" aria-label="Your syndicate stats" data-testid="home-stats">
      {stats.map((s) => (
        <div className="home-stat" key={s.label} title={s.title}>
          <dt>{s.label}</dt>
          <dd className={s.tone}>{s.value}</dd>
        </div>
      ))}
    </dl>
  );
};

/** Compact active bounty perk timers (private to the owner). */
export const BoostChips: React.FC<{ view: FogOfWarView }> = ({ view }) => {
  const ent = view.myEnterprise;
  const atk = Math.max(0, (ent.attackBoostUntil ?? 0) - view.now);
  const def = Math.max(0, (ent.defenseBoostUntil ?? 0) - view.now);
  if (atk <= 0 && def <= 0) return null;
  return (
    <div className="boost-chips" data-testid="boost-chips" aria-label="Active bounty perks">
      {atk > 0 && <span className="boost-chip atk">+15% Attack · {formatCooldown(atk)}</span>}
      {def > 0 && <span className="boost-chip def">+15% Defense · {formatCooldown(def)}</span>}
    </div>
  );
};

export const HomeSummary: React.FC<{ view: FogOfWarView; pending?: boolean }> = ({ view, pending }) => (
  <div className="home-summary span-12">
    <div className="home-overview">
      <HomeJackpot view={view} pending={pending} />
      <RoundHeader roundId={view.roundId} roundEnd={view.roundEnd} now={view.now} wallClockOffset={view.wallClockOffset} />
    </div>
    <HomeStats view={view} pending={pending} />
    <BoostChips view={view} />
  </div>
);
