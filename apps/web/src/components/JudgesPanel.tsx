import React, { useState } from "react";
import { RANK_TIER_SPECS } from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";
import { JUDGES_THIEF_HINT, type JudgesStep } from "../engine/judgesDemo";
import { TESTNET_MANIFEST } from "../engine/testnet";
import "../styles/judges.css";

interface Props {
  view: FogOfWarView;
  completed: JudgesStep[];
  onComplete: (step: JudgesStep) => void;
  onGo: (page: "crew" | "rivals" | "live") => void;
  onReset: () => void;
  onOpenProof: () => void;
}

export const JudgesPanel: React.FC<Props> = ({ view, completed, onComplete, onGo, onReset, onOpenProof }) => {
  const [showRankings, setShowRankings] = useState(false);
  const rankings = [...view.directory]
    .map((d) => d.publicInfo)
    .sort((a, b) => b.rankTier - a.rankTier || b.wins - a.wins || a.losses - b.losses || a.name.localeCompare(b.name));

  const steps: Array<{ id: JudgesStep; label: string; action: () => void }> = [
    { id: "hire", label: "Hire units in Crew", action: () => onGo("crew") },
    { id: "scout", label: "Scout a rival", action: () => onGo("rivals") },
    { id: "raid", label: "Raid a rival syndicate", action: () => onGo("rivals") },
    { id: "thief", label: "Hit the Bot Thief", action: () => onGo("rivals") },
    { id: "history", label: "View Past Attacks", action: () => { onGo("live"); setTimeout(() => document.getElementById("past-attacks-title")?.scrollIntoView({ block: "center" }), 50); } },
    { id: "rankings", label: "View rankings", action: () => { setShowRankings((v) => !v); onComplete("rankings"); } },
  ];

  return (
    <section className="judges-panel" aria-label="Hackathon Judges Demo">
      <div className="judges-top">
        <div>
          <h1>Hackathon Judges Demo</h1>
          <p>Separate local sandbox with pre-funded test syndicates. Test USDC has no real value.</p>
        </div>
        <div className="judges-actions">
          <a href="/" className="btn btn-ghost">Home</a>
          <button type="button" className="btn btn-ghost" onClick={onReset}>Reset Demo</button>
        </div>
      </div>

      <details className="judges-checklist" open>
        <summary>Try the game <span>{completed.length}/{steps.length} complete</span></summary>
        <ol>
          {steps.map((s, i) => {
            const done = completed.includes(s.id);
            return (
              <li key={s.id} className={done ? "done" : ""}>
                <button type="button" onClick={s.action} data-step={s.id} aria-expanded={s.id === "rankings" ? showRankings : undefined}>
                  <span className="judges-check" aria-hidden="true">{done ? "✓" : i + 1}</span>
                  <span>{s.label}</span>
                  {done && <span className="judges-sr"> (completed)</span>}
                </button>
              </li>
            );
          })}
        </ol>
        <p className="judges-hint">Demo hint: the Bot Thief is disguised as <strong>{JUDGES_THIEF_HINT}</strong>. Shields start expired here so you can raid right away.</p>
      </details>

      {showRankings && (
        <div className="judges-rankings">
          <h2>Demo Syndicate Rankings</h2>
          <ol>
            {rankings.map((e, i) => (
              <li key={e.id}>
                <span>{i + 1}. {e.name}{e.id === view.myEnterprise.id ? " (You)" : ""}</span>
                <span className={"rank-badge t" + e.rankTier}>{RANK_TIER_SPECS[e.rankTier].shortLabel}</span>
                <span>{e.wins}W / {e.losses}L</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="judges-proof">
        <span>On-chain proof:</span>
        <a href={"https://stellar.expert/explorer/testnet/contract/" + TESTNET_MANIFEST.contractId} target="_blank" rel="noopener noreferrer">
          Stellar Testnet contract ↗
        </a>
        <button type="button" onClick={onOpenProof}>Open Demo &amp; Proof</button>
      </div>
    </section>
  );
};
