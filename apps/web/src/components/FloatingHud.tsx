import { BoostName } from "./BoostName";
import React from "react";
import { formatDuration, formatUsdc, PROJECT_NAME, RANK_TIER_SPECS } from "../engine/constants";
import { HudTurns } from "./TurnRegen";
import { formatCooldown, type FogOfWarView } from "../engine/gameEngine";
import { ClockArt, ShieldArt, VaultArt } from "./Icons";
import { shortenAddress, type WalletSession } from "../engine/wallet";

interface FloatingHudProps {
  view: FogOfWarView;
  turnsView?: FogOfWarView;
  cashView?: FogOfWarView;
  chainPending?: boolean;
  profileCount: number;
  onOpenProfiles: () => void;
  onOpenDemoDrawer: () => void;
  onGoHome: () => void;
  onlineCount: number;
  onOpenLive: () => void;
  wallet: WalletSession;
  onOpenWallet: () => void;
  /** "google" or "wallet": which sign-in is active on /play. */
  signedInAs?: "google" | "wallet" | null;
  /** Google mode before an on-chain enterprise exists: hide local simulated stats. */
  hideLocalStats?: boolean;
  onSignOut?: () => void;
  alerts?: React.ReactNode;
}

export const FloatingHud: React.FC<FloatingHudProps> = ({
  view,
  turnsView,
  cashView,
  chainPending,
  profileCount,
  onOpenProfiles,
  onOpenDemoDrawer,
  onGoHome,
  onlineCount,
  onOpenLive,
  wallet,
  onOpenWallet,
  signedInAs,
  hideLocalStats,
  onSignOut,
  alerts,
}) => {
  const roundRemaining = Math.max(0, view.roundEnd - view.now);
  const myRank = RANK_TIER_SPECS[view.myRankTier];
  const shieldRemaining = Math.max(0, view.myEnterprise.protectionUntil - view.now);

  return (
    <header className="floating-hud" aria-label="Syndicate HUD">
      <div className="hud-brand-group">
      <button
        type="button"
        className="hud-brand-btn"
        onClick={onGoHome}
        title="Return to HQ"
      >
        <img src="/art/emblem.jpg" alt="mobsters-enterprise crest" className="hud-crest-img" width={36} height={36} />
        <span className="hud-title-wrap">
          <span className="hud-title">{PROJECT_NAME}</span>
          <span className="hud-subtitle">Round #{view.roundId} · Test USDC Strategy</span>
        </span>
      </button>

        {alerts}
      </div>

      <div className="hud-metrics" data-local-stats={hideLocalStats ? "hidden" : undefined}>
        {!hideLocalStats && (<>
        <button
          type="button"
          className="profile-switch-btn"
          onClick={onOpenProfiles}
          title="Switch or manage syndicate profiles"
        >
          <span className="profile-dot" />
          <span><BoostName view={view} id={view.myEnterprise.id} name={view.myEnterprise.name} showTimer /></span>
          <span
            className={`hud-rank-chip t${myRank.tier}`}
            title={`Tier ${myRank.tier} · ${myRank.name} (Effective Power: ${view.myEffectivePower})`}
          >
            T{myRank.tier}
          </span>
          <span style={{ opacity: 0.72, fontSize: "0.72rem" }}>({profileCount}) ▾</span>
        </button>

        <div className="hud-pill emerald" title="Your Testnet USDC Vault Balance (unlocked + locked)">
          <VaultArt size={15} />
          <span style={{ opacity: 0.75, fontSize: "0.72rem" }}>Vault</span>
          <span data-testid="hud-vault-total">{chainPending ? "—" : formatUsdc((cashView ?? view).myEnterprise.cash)}</span>
        </div>
        {(() => {
          const atk = Math.max(0, (view.myEnterprise.attackBoostUntil ?? 0) - view.now);
          const def = Math.max(0, (view.myEnterprise.defenseBoostUntil ?? 0) - view.now);
          if (atk <= 0 && def <= 0) return null;
          return (
            <div className="hud-pill" data-testid="hud-boosts" title="Active bounty perks">
              {atk > 0 && <span className="boost-chip atk">ATK +15% {formatCooldown(atk)}</span>}
              {def > 0 && <span className="boost-chip def">DEF +15% {formatCooldown(def)}</span>}
            </div>
          );
        })()}

        <HudTurns view={turnsView ?? view} />

        <div
          className={`hud-pill hud-shield-pill ${view.myProtectionActive ? "emerald" : "crimson"}`}
          title="24-hour New Syndicate Protection"
        >
          <ShieldArt size={14} />
          <span>
            {view.finalShieldsDown
              ? "Shields down: final 24h"
              : view.myProtectionActive ? `Shield ${formatDuration(shieldRemaining)}` : "Exposed"}
          </span>
        </div>

        </>)}
        <button
          type="button"
          className="hud-pill hud-online-pill"
          onClick={onOpenLive}
          title="See who's online and past attacks"
          data-testid="hud-online-pill"
        >
          <span className="presence-dot online" aria-hidden="true" />
          <span>{onlineCount} Online</span>
        </button>

        <div className="hud-pill hud-round-pill" title="72-hour Round Clock">
          <ClockArt size={14} />
          <span>{roundRemaining > 0 ? formatDuration(roundRemaining) : "Ended"}</span>
        </div>

        {signedInAs === "google" ? (
          <span className="hud-wallet-btn connected" data-testid="hud-identity" title="Signed in with Google">
            <span className="presence-dot online" aria-hidden="true" />
            <span>Signed in with Google</span>
          </span>
        ) : wallet.connected && wallet.publicKey ? (
          <button
            type="button"
            className="hud-wallet-btn connected"
            onClick={onOpenWallet}
            title="Stellar wallet connected — view or disconnect"
            data-testid="hud-wallet-btn"
          >
            <span className="presence-dot online" aria-hidden="true" />
            <span className="mono">{signedInAs === "wallet" ? "Wallet " : ""}{shortenAddress(wallet.publicKey)}</span>
          </button>
        ) : (
          <button
            type="button"
            className="hud-wallet-btn"
            onClick={onOpenWallet}
            title="Connect your Stellar wallet"
            data-testid="hud-wallet-btn"
          >
            <span aria-hidden="true">◈</span>
            <span>Connect Wallet</span>
          </button>
        )}
        {signedInAs && onSignOut && (
          <button type="button" className="hud-wallet-btn" onClick={onSignOut} data-testid="hud-signout" title="Sign out">
            Sign out
          </button>
        )}

        <button
          type="button"
          className="hud-drawer-btn"
          onClick={onOpenDemoDrawer}
          title="Open Sandbox Time Controls & Live Stellar Testnet Proof"
        >
          <span aria-hidden="true">⛓</span>
          <span>Demo &amp; Proof</span>
        </button>
      </div>
    </header>
  );
};
