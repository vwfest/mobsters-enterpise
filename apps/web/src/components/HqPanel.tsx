import React, { useState } from "react";
import { formatDuration, formatUsdc, formatUsdcExact, ONE_USDC } from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";
import { ClockArt, ShieldArt, VaultArt } from "./Icons";

interface HqPanelProps {
  view: FogOfWarView;
  onDeposit: (amount: bigint) => void;
  onWithdraw: (amount: bigint) => void;
  onLock: (amount: bigint) => void;
  onAdvanceTime: (secs: number) => void;
  onSettle: () => void;
  onNewRound: () => void;
}

const VAULT_PRESETS = [
  { label: "$10", amount: 10n * ONE_USDC },
  { label: "$25 ★", amount: 25n * ONE_USDC },
  { label: "$50", amount: 50n * ONE_USDC },
];

export const HqPanel: React.FC<HqPanelProps> = ({
  view,
  onDeposit,
  onWithdraw,
  onLock,
  onAdvanceTime,
  onSettle,
  onNewRound,
}) => {
  const [selectedAmt, setSelectedAmt] = useState<bigint>(25n * ONE_USDC);
  const ent = view.myEnterprise;
  const roundEnded = view.now >= view.roundEnd;
  const shieldLeft = Math.max(0, ent.protectionUntil - view.now);

  return (
    <div className="panel-grid">
      {/* Vault & Liquidity Card */}
      <section className="card gold-border span-7">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <VaultArt size={22} /> Real USDC Vault
            </h2>
            <div className="card-sub">
              Cash is real at all times. Withdraw any unlocked USDC anytime, or settle at 72h round end.
            </div>
          </div>
          <span className={`tag ${view.solvency.exactMatch ? "emerald" : "crimson"}`}>
            {view.solvency.exactMatch ? "1:1 Solvency OK" : "Audit Alert"}
          </span>
        </div>

        <div className="stat-row" style={{ marginBottom: 14 }}>
          <div className="stat-box">
            <div className="stat-label">Total Vault</div>
            <div className="stat-value emerald">{formatUsdc(ent.cash)}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Unlocked</div>
            <div className="stat-value">{formatUsdc(view.myUnlockedCash)}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Locked</div>
            <div className="stat-value gold">{formatUsdc(ent.lockedCash)}</div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="preset-row">
            {VAULT_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`preset-btn ${selectedAmt === p.amount ? "selected" : ""}`}
                onClick={() => setSelectedAmt(p.amount)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn btn-emerald"
              disabled={roundEnded || ent.settled}
              onClick={() => onDeposit(selectedAmt)}
            >
              + Deposit {formatUsdc(selectedAmt)}
            </button>
            <button
              type="button"
              className="btn btn-gold"
              disabled={ent.settled || view.myUnlockedCash < selectedAmt}
              onClick={() => onWithdraw(selectedAmt)}
            >
              ↑ Withdraw {formatUsdc(selectedAmt)}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={roundEnded || ent.settled}
              onClick={() => onLock(ent.lockedCash > 0n ? 0n : ent.cash / 2n)}
            >
              {ent.lockedCash > 0n ? "Unlock Vault" : "Lock 50%"}
            </button>
          </div>
        </div>
      </section>

      {/* Syndicate Power & Shield Card */}
      <section className="card span-5">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <ShieldArt size={20} /> Syndicate Readiness
            </h2>
            <div className="card-sub">
              {ent.wins} Wins · {ent.losses} Losses · {ent.pendingBonusTurns > 0 ? `+${ent.pendingBonusTurns} turns queued` : "No queued bonus turns"}
            </div>
          </div>
        </div>

        <div className="stat-row" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", marginBottom: 12 }}>
          <div className="stat-box">
            <div className="stat-label">Total Attack</div>
            <div className="stat-value crimson">{view.myAttackPower}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Total Defense</div>
            <div className="stat-value emerald">{view.myDefensePower}</div>
          </div>
        </div>

        <div className="unit-stats" style={{ marginBottom: 12 }}>
          <span className="tag crimson">Hitmen: {ent.hitmen}</span>
          <span className="tag gold">Thugs: {ent.thugs}</span>
          <span className="tag emerald">Bodyguards: {ent.bodyguards}</span>
        </div>

        <div className="card-sub" style={{ lineHeight: 1.45 }}>
          {view.myProtectionActive
            ? `24h Protection active for ${formatDuration(shieldLeft)}. Attacking any rival drops your shield immediately; scouting keeps it intact.`
            : "Protection expired — your syndicate can attack and be attacked."}
        </div>
      </section>

      {/* Sandbox Time Controls & Round Settlement */}
      <section className="card span-6">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <ClockArt size={20} /> Sandbox Clock &amp; Settlement
            </h2>
            <div className="card-sub">
              Fast-forward the 10m turn cycles, 24h protection window, or 72h round end to test every rule.
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          <button type="button" className="btn btn-ghost" onClick={() => onAdvanceTime(600)}>
            +10 min (+25 turns)
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onAdvanceTime(3600)}>
            +1 hour (+150 turns)
          </button>
          <button type="button" className="btn btn-gold" onClick={() => onAdvanceTime(86_400)}>
            +24h (Drop Shields)
          </button>
          <button
            type="button"
            className="btn btn-crimson"
            disabled={roundEnded}
            onClick={() => onAdvanceTime(Math.max(1, view.roundEnd - view.now))}
          >
            End 72h Round
          </button>
        </div>

        {roundEnded && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 10, borderTop: "1px solid var(--border-subtle)" }}>
            <button
              type="button"
              className="btn btn-emerald"
              disabled={ent.settled}
              onClick={onSettle}
            >
              {ent.settled ? "Vault Settled" : `Settle Final ${formatUsdc(ent.cash)}`}
            </button>
            <button type="button" className="btn btn-gold" onClick={onNewRound}>
              Start Fresh Round
            </button>
          </div>
        )}
      </section>

      {/* Private Activity Feed & On-Chain Solvency Proof */}
      <section className="card span-6">
        <div className="card-header">
          <div>
            <h2 className="card-title">Syndicate Wire</h2>
            <div className="card-sub">
              Contract Treasury: {formatUsdcExact(view.solvency.contractUsdcBalance)} · Bounty Pool: {formatUsdcExact(view.bountyPool)}
            </div>
          </div>
        </div>
        <div className="log-list">
          {view.visibleLogs.slice(0, 8).map((entry) => (
            <div key={entry.id} className={`log-item ${entry.kind}`}>
              <div style={{ fontWeight: 800 }}>{entry.title}</div>
              <div style={{ color: "var(--text-secondary)", marginTop: 2 }}>{entry.detail}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
