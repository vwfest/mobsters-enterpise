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
            <h2 className="card-title">Bounties</h2>
            <div className="card-sub">
              Both contracts cost <strong>{BOUNTY_COST_TURNS} turns</strong> (+ {formatUsdc(DEFAULT_BOUNTY_USDC_COST)} mission fee). Pick extra turns or instant USDC.
            </div>
          </div>
          <span className="tag emerald">Bounty Pool: {formatUsdc(view.bountyPool)}</span>
        </div>

        <div className="bounty-choice-grid">
          <article className="bounty-choice-card">
            <div className="bounty-big-num gold">+{BOUNTY_BONUS_TURNS} Turns</div>
            <h3 style={{ margin: 0 }}>Bonus Turns Next Cycle</h3>
            <p className="card-sub" style={{ margin: 0, lineHeight: 1.55 }}>
              Added automatically on your next 10-minute turn cycle so you can hire a bigger crew faster.
            </p>
            <div className="unit-stats">
              <span className="tag gold">Queued: +{ent.pendingBonusTurns} turns</span>
              <span className="tag">Cost: {BOUNTY_COST_TURNS} turns</span>
            </div>
            <button
              type="button"
              className="btn btn-gold"
              style={{ width: "100%", marginTop: "auto" }}
              disabled={!canAfford}
              onClick={() => onClaimBounty("bonus_turns")}
            >
              Claim +{BOUNTY_BONUS_TURNS} Bonus Turns
            </button>
          </article>

          <article className="bounty-choice-card">
            <div className="bounty-big-num emerald">+{formatUsdc(BOUNTY_USDC_REWARD)}</div>
            <h3 style={{ margin: 0 }}>Real USDC Payout</h3>
            <p className="card-sub" style={{ margin: 0, lineHeight: 1.55 }}>
              Paid straight into your unlocked USDC vault from the city bounty pool — withdrawable anytime.
            </p>
            <div className="unit-stats">
              <span className="tag emerald">Instant Vault Credit</span>
              <span className="tag">Cost: {BOUNTY_COST_TURNS} turns</span>
            </div>
            <button
              type="button"
              className="btn btn-emerald"
              style={{ width: "100%", marginTop: "auto" }}
              disabled={!canAfford || view.bountyPool < BOUNTY_USDC_REWARD}
              onClick={() => onClaimBounty("usdc")}
            >
              Claim +{formatUsdc(BOUNTY_USDC_REWARD)} Real USDC
            </button>
          </article>
        </div>
      </section>
    </div>
  );
};
