import React, { useEffect } from "react";
import { formatUsdc, formatUsdcExact } from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";
import { ChainProofPanel } from "./ChainProofPanel";
import { ClockArt } from "./Icons";
import type { WalletSession } from "../engine/wallet";

interface DemoProofDrawerProps {
  open: boolean;
  view: FogOfWarView;
  onClose: () => void;
  onAdvanceTime: (secs: number) => void;
  onSettle: () => void;
  onNewRound: () => void;
  onResetWorld: () => void;
  wallet: WalletSession;
  onOpenWallet: () => void;
}

export const DemoProofDrawer: React.FC<DemoProofDrawerProps> = ({
  open,
  view,
  onClose,
  onAdvanceTime,
  onSettle,
  onNewRound,
  onResetWorld,
  wallet,
  onOpenWallet,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const ent = view.myEnterprise;
  const roundEnded = view.now >= view.roundEnd;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Demo Controls and Stellar Testnet Proof"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-sheet">
        <div className="drawer-header">
          <div>
            <div className="guide-kicker">Judges &amp; Testing Tools</div>
            <h2 className="card-title" style={{ marginTop: 2 }}>Demo Controls &amp; Testnet Proof</h2>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close ✕
          </button>
        </div>

        <div className="drawer-body">
          {/* Sandbox Clock & Settlement */}
          <section className="card gold-border" style={{ marginBottom: 16 }}>
            <div className="card-header">
              <div>
                <h3 className="card-title">
                  <ClockArt size={18} /> Sandbox Clock &amp; Round Controls
                </h3>
                <div className="card-sub">
                  Fast-forward the local sandbox clock to test turn regen, shield expiry, and 72h round settlement.
                </div>
              </div>
              <span className={`tag ${view.solvency.exactMatch ? "emerald" : "crimson"}`}>
                {view.solvency.exactMatch ? "1:1 Solvency OK" : "Audit Alert"}
              </span>
            </div>

            <div className="preset-row" style={{ marginBottom: 12 }}>
              <button type="button" className="btn btn-ghost" onClick={() => onAdvanceTime(600)}>
                +10 min (+25 turns)
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => onAdvanceTime(3600)}>
                +1 hr
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => onAdvanceTime(43200)}>
                +12h Drop Shields
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => onAdvanceTime(259200)}>
                End 72h Round
              </button>
            </div>

            <div className="preset-row" style={{ marginBottom: 12 }}>
              <button
                type="button"
                className="btn btn-gold"
                disabled={!roundEnded || ent.settled}
                onClick={onSettle}
              >
                Settle Round
              </button>
              <button
                type="button"
                className="btn btn-emerald"
                disabled={!roundEnded}
                onClick={onNewRound}
              >
                Start Next Round
              </button>
              <button type="button" className="btn btn-crimson" onClick={onResetWorld}>
                Reset Demo World
              </button>
            </div>

            <div className="stat-row">
              <div className="stat-box">
                <div className="stat-label">Contract Balance</div>
                <div className="stat-value mono" style={{ fontSize: "0.95rem" }}>
                  {formatUsdcExact(view.solvency.contractUsdcBalance)}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Bounty Pool</div>
                <div className="stat-value emerald" style={{ fontSize: "0.95rem" }}>
                  {formatUsdc(view.bountyPool)}
                </div>
              </div>
            </div>
          </section>

          {/* Live Stellar Testnet Proof & Freighter */}
          <ChainProofPanel wallet={wallet} onOpenWallet={onOpenWallet} />
        </div>
      </div>
    </div>
  );
};
