import React from "react";
import {
  BOUNTY_BONUS_TURNS,
  BOUNTY_COST_TURNS,
  DEFAULT_BOUNTY_USDC_COST,
  formatUsdc,
  type BountyReward,
} from "../engine/constants";
import { bountyCooldownRemaining, formatCooldown, type FogOfWarView } from "../engine/gameEngine";

interface BountiesPanelProps {
  view: FogOfWarView;
  onClaimBounty: (reward: BountyReward) => void;
}

export const BountiesPanel: React.FC<BountiesPanelProps> = ({ view, onClaimBounty }) => {
  const ent = view.myEnterprise;
  const roundEnded = view.now >= view.roundEnd;
  const cooldown = bountyCooldownRemaining(ent, view.now);
  const defenseCooldown = bountyCooldownRemaining(ent, view.now, "defense_boost");
  const onCooldown = cooldown > 0;
  const defenseOnCooldown = defenseCooldown > 0;
  const canAfford =
    !roundEnded &&
    !ent.settled &&
    !onCooldown &&
    ent.turns >= BOUNTY_COST_TURNS &&
    ent.cash >= DEFAULT_BOUNTY_USDC_COST;
  const canAffordDefense = !roundEnded && !ent.settled && !defenseOnCooldown && ent.turns >= BOUNTY_COST_TURNS && ent.cash >= DEFAULT_BOUNTY_USDC_COST;
  const attackLeft = Math.max(0, (ent.attackBoostUntil ?? 0) - view.now);
  const defenseLeft = Math.max(0, (ent.defenseBoostUntil ?? 0) - view.now);
  const costLabel = `${BOUNTY_COST_TURNS} turns + ${formatUsdc(DEFAULT_BOUNTY_USDC_COST)}`;

  return (
    <div className="panel-grid">
      <section className="card gold-border span-12">
        <div className="card-header">
          <div>
            <h2 className="card-title">Bounties</h2>
            <div className="card-sub">
              Every contract costs <strong>{costLabel}</strong> mission fee. Pick a perk. Limit:{" "}
              <strong>1 Daily pick (Turns or Attack) per 24 hours</strong>, plus <strong>1 Defense boost per 24 hours</strong>.
            </div>
          </div>
          <span className="tag emerald">Bounty Pool: {formatUsdc(view.bountyPool)}</span>
        </div>

        <div className="bounty-cooldown-row">
          <div
            className={`bounty-cooldown ${onCooldown ? "active" : "ready"}`}
            data-testid="bounty-cooldown"
            role="status"
          >
            {onCooldown ? `Daily pick: next in ${formatCooldown(cooldown)}` : "Daily pick available now"}
          </div>
          <div
            className={`bounty-cooldown ${defenseOnCooldown ? "active" : "ready"}`}
            data-testid="defense-cooldown"
            role="status"
          >
            {defenseOnCooldown ? `Defense: next in ${formatCooldown(defenseCooldown)}` : "Defense available now"}
          </div>
        </div>

        <div className="bounty-choice-grid bounty-choice-grid-3">
          <article className="bounty-choice-card">
            <div className="bounty-big-num gold">+{BOUNTY_BONUS_TURNS} Turns</div>
            <h3 style={{ margin: 0 }}>Bonus Turns Next Cycle</h3>
            <p className="card-sub" style={{ margin: 0, lineHeight: 1.55 }}>
              Added automatically on your next 10-minute turn cycle so you can hire a bigger crew faster.
            </p>
            <div className="unit-stats">
              <span className="tag gold">Queued: +{ent.pendingBonusTurns} turns</span>
              <span className="tag">Cost: {costLabel}</span>
            </div>
            <button
              type="button"
              className="btn btn-gold"
              style={{ width: "100%", marginTop: "auto" }}
              disabled={!canAfford}
              onClick={() => onClaimBounty("bonus_turns")}
            >
              {onCooldown ? `Next claim in ${formatCooldown(cooldown)}` : `Claim +${BOUNTY_BONUS_TURNS} Bonus Turns`}
            </button>
          </article>

          <article className="bounty-choice-card">
            <div className="bounty-big-num crimson">+15% Attack</div>
            <h3 style={{ margin: 0 }}>Attack Boost · 5 min</h3>
            <p className="card-sub" style={{ margin: 0, lineHeight: 1.55 }}>
              Your raids hit 15% harder for 5 minutes, and your name glows. Does not change your Syndicate Rank.
            </p>
            <div className="unit-stats">
              <span className="tag crimson">{attackLeft > 0 ? `Active: ${formatCooldown(attackLeft)} left` : "Not active"}</span>
              <span className="tag">Cost: {costLabel}</span>
            </div>
            <button
              type="button"
              className="btn btn-crimson"
              style={{ width: "100%", marginTop: "auto" }}
              disabled={!canAfford}
              onClick={() => onClaimBounty("attack_boost")}
            >
              {onCooldown ? `Next claim in ${formatCooldown(cooldown)}` : "Claim +15% Attack"}
            </button>
          </article>

          <article className="bounty-choice-card">
            <div className="bounty-big-num emerald">+15% Defense</div>
            <h3 style={{ margin: 0 }}>Defense Boost · 5 min</h3>
            <p className="card-sub" style={{ margin: 0, lineHeight: 1.55 }}>
              Your defenses are 15% stronger for 5 minutes, and your name glows. Does not change your Syndicate Rank.
            </p>
            <div className="unit-stats">
              <span className="tag emerald">{defenseLeft > 0 ? `Active: ${formatCooldown(defenseLeft)} left` : "Not active"}</span>
              <span className="tag">Cost: {costLabel}</span>
            </div>
            <button
              type="button"
              className="btn btn-emerald"
              style={{ width: "100%", marginTop: "auto" }}
              disabled={!canAffordDefense}
              onClick={() => onClaimBounty("defense_boost")}
            >
              {defenseOnCooldown ? `Next in ${formatCooldown(defenseCooldown)}` : "Claim +15% Defense"}
            </button>
          </article>
        </div>
      </section>
    </div>
  );
};
