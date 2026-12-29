import React from "react";
import { formatDuration, formatUsdc, MAX_TURNS, PROJECT_NAME } from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";
import { ClockArt, ShieldArt, SyndicateCrest, VaultArt } from "./Icons";

interface FloatingHudProps {
  view: FogOfWarView;
  profileCount: number;
  onOpenProfiles: () => void;
}

export const FloatingHud: React.FC<FloatingHudProps> = ({
  view,
  profileCount,
  onOpenProfiles,
}) => {
  const roundRemaining = Math.max(0, view.roundEnd - view.now);
  const shieldRemaining = Math.max(0, view.myEnterprise.protectionUntil - view.now);

  return (
    <header className="floating-hud" aria-label="Syndicate HUD">
      <div className="hud-brand">
        <SyndicateCrest size={38} />
        <div className="hud-title-wrap">
          <span className="hud-title">{PROJECT_NAME}</span>
          <span className="hud-subtitle">
            Round #{view.roundId} · {view.solvency.exactMatch ? "1:1 Solvency Verified" : "Check Solvency"}
          </span>
        </div>
      </div>

      <div className="hud-metrics">
        <button
          type="button"
          className="profile-switch-btn"
          onClick={onOpenProfiles}
          title="Switch or manage syndicate profiles"
        >
          <span className="profile-dot" />
          <span>{view.myEnterprise.name}</span>
          <span style={{ opacity: 0.75, fontSize: "0.72rem" }}>({profileCount}) ▾</span>
        </button>

        <div className="hud-pill emerald" title="Real USDC Vault Balance">
          <VaultArt size={16} />
          <span>{formatUsdc(view.myEnterprise.cash)}</span>
        </div>

        <div className="hud-pill gold" title="Turns (25 every 10m, max 1,500)">
          <span>⚡ {view.myEnterprise.turns}/{MAX_TURNS}</span>
          {view.myNextTurnInSecs > 0 && (
            <span style={{ opacity: 0.75, fontSize: "0.72rem" }}>
              +{formatDuration(view.myNextTurnInSecs)}
            </span>
          )}
        </div>

        <div
          className={`hud-pill ${view.myProtectionActive ? "emerald" : "crimson"}`}
          title="24-hour New Enterprise Protection"
        >
          <ShieldArt size={15} />
          <span>
            {view.myProtectionActive ? `Shield ${formatDuration(shieldRemaining)}` : "Exposed"}
          </span>
        </div>

        <div className="hud-pill" title="72-hour Round Clock">
          <ClockArt size={15} />
          <span>{roundRemaining > 0 ? formatDuration(roundRemaining) : "Round Ended"}</span>
        </div>
      </div>
    </header>
  );
};
