import React from "react";
import { formatDuration } from "../engine/constants";
import { formatRaidBreakdown, type RaidBreakdownInput } from "../engine/v2Rules";

export interface RaidBreakdownCardProps {
  raid: RaidBreakdownInput;
  opponentName: string;
  onRevenge?: () => void;
}

export const RaidBreakdownCard: React.FC<RaidBreakdownCardProps> = ({
  raid,
  opponentName,
  onRevenge,
}) => {
  const s = formatRaidBreakdown(raid);
  return (
    <div
      className="action-box"
      data-testid="raid-breakdown-card"
      style={{ marginTop: 8, padding: "10px 12px" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <strong style={{ fontSize: "0.86rem" }}>
          {raid.viewerRole === "attacker"
            ? raid.attackerWon
              ? `Raid Victory vs ${opponentName}`
              : `Raid Repelled by ${opponentName}`
            : raid.attackerWon
              ? `Raided by ${opponentName}`
              : `Defended against ${opponentName}`}
        </strong>
        <span className="tag gold" data-testid="raid-points-delta">
          {s.pointsDeltaLabel}
        </span>
      </div>
      <div className="unit-stats" style={{ marginTop: 6, flexWrap: "wrap" }}>
        <span className="tag emerald" data-testid="raid-usdc-delta">
          USDC: {s.usdcDeltaLabel}
        </span>
        <span className="tag" data-testid="raid-attacker-losses">
          Attacker lost: {raid.attackerLossesUnknown ? "Unavailable" : s.attackerCrewLost}
        </span>
        <span className="tag" data-testid="raid-defender-losses">
          Defender lost: {raid.defenderLossesUnknown ? "Unavailable" : s.defenderCrewLost}
        </span>
        {s.revengeGranted && (
          <span className="tag crimson" data-testid="raid-revenge-status">
            {s.revengeActive
              ? `Revenge ready · ${formatDuration(s.revengeRemainingSecs)} left`
              : "Revenge expired"}
          </span>
        )}
      </div>
      {raid.viewerRole === "defender" && s.revengeActive && onRevenge && (
        <button
          type="button"
          className="btn btn-crimson"
          style={{ marginTop: 8 }}
          onClick={onRevenge}
          data-testid="raid-feed-revenge-btn"
        >
          Revenge ({formatDuration(s.revengeRemainingSecs)})
        </button>
      )}
    </div>
  );
};
