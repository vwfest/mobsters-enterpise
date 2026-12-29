import React from "react";
import {
  BOUNTY_BONUS_TURNS,
  BOUNTY_COST_TURNS,
  BOUNTY_USDC_REWARD,
  DEFAULT_BOUNTY_USDC_COST,
  formatUsdc,
  type BountyReward,
} from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";

interface BountiesPanelProps {
  view: FogOfWarView;
  onClaimBounty: (reward: BountyReward) => void;
}

export const BountiesPanel: React.FC<BountiesPanelProps> = ({ view, onClaimBounty }) => {
  const ent = view.myEnterprise;
  const roundEnded = view.now >= view.roundEnd;
  const canAfford =
    !roundEnded &&
    !ent.settled &&
    ent.turns >= BOUNTY_COST_TURNS &&
    ent.cash >= DEFAULT_BOUNTY_USDC_COST;

  return (
    <div className="panel-grid">
      <section className="card gold-border span-12">
        <div className="card-header">
          <div>
            <h2 className="card-title">Syndicate Bounties</h2>
            <div className="card-sub">
              Cost: {BOUNTY_COST_TURNS} turns + {formatUsdc(DEFAULT_BOUNTY_USDC_COST)} mission fee (3% city siphon · 97% bounty pool).
            </div>
          </div>
          <span className="tag emerald">Segregated Pool: {formatUsdc(view.bountyPool)}</span>
        </div>

        <div className="panel-grid" style={{ marginTop: 0 }}>
          <article className="unit-card span-6">
            <h3 style={{ margin: 0 }}>Option A · Momentum (+{BOUNTY_BONUS_TURNS} Turns)</h3>
            <p className="card-sub" style={{ margin: 0, lineHeight: 1.5 }}>
              Queues <strong>+{BOUNTY_BONUS_TURNS} bonus turns</strong> that automatically credit on your next 10-minute cycle. Ideal for snowballing your garrison.
            </p>
            <div className="unit-stats">
              <span className="tag gold">Queued Now: +{ent.pendingBonusTurns} turns</span>
              <span className="tag">Cost: {BOUNTY_COST_TURNS} turns</span>
            </div>
            <button
              type="button"
              className="btn btn-gold"
              disabled={!canAfford}
              onClick={() => onClaimBounty("bonus_turns")}
            >
              Run Bounty → +{BOUNTY_BONUS_TURNS} Turns Next Cycle
            </button>
          </article>

          <article className="unit-card span-6">
            <h3 style={{ margin: 0 }}>Option B · Cash Contract (+{formatUsdc(BOUNTY_USDC_REWARD)})</h3>
            <p className="card-sub" style={{ margin: 0, lineHeight: 1.5 }}>
              Pays <strong>{formatUsdc(BOUNTY_USDC_REWARD)} real USDC</strong> straight into your vault from the segregated bounty pool without touching other players&apos; deposits.
            </p>
            <div className="unit-stats">
              <span className="tag emerald">Payout: {formatUsdc(BOUNTY_USDC_REWARD)}</span>
              <span className="tag">Pool Available: {formatUsdc(view.bountyPool)}</span>
            </div>
            <button
              type="button"
              className="btn btn-emerald"
              disabled={!canAfford || view.bountyPool < BOUNTY_USDC_REWARD}
              onClick={() => onClaimBounty("usdc")}
            >
              Run Bounty → Collect {formatUsdc(BOUNTY_USDC_REWARD)}
            </button>
          </article>
        </div>
      </section>
    </div>
  );
};
