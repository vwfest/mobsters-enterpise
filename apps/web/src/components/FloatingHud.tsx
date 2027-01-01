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
  /** Classic layout: quick-link navigation (presentation only). */
  onNavigate?: (page: "hq" | "crew" | "rivals" | "bounties" | "live" | "guide") => void;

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
  onNavigate,

}) => {
  const roundRemaining = Math.max(0, view.roundEnd - view.now);
  const myRank = RANK_TIER_SPECS[view.myRankTier];
  const shieldRemaining = Math.max(0, view.myEnterprise.protectionUntil - view.now);

  return (
    <header className="floating-hud classic-hud" aria-label="Syndicate HUD">
      {/* Classic thin utility bar: vault on the left, alerts + account links on the right. */}
      <div className="classic-utility" data-testid="classic-utility">
        <div className="classic-utility-left">
          {!hideLocalStats && (
            <span className="classic-util-vault" title="Your Testnet USDC Vault Balance (unlocked + locked)">
              <VaultArt size={14} />
              <span className="classic-util-label">Vault</span>
              <strong>{chainPending ? "—" : formatUsdc((cashView ?? view).myEnterprise.cash)}</strong>
            </span>
          )}
          {!hideLocalStats && (
            <span className="classic-util-turns" title="Available turns">
              <span aria-hidden="true">⚡</span> {(turnsView ?? view).myEnterprise.turns.toLocaleString()}
            </span>
          )}
        </div>
        <div className="classic-utility-right">
          {alerts}
          {onNavigate && (
            <button type="button" className="classic-util-link" onClick={() => onNavigate("guide")} data-testid="classic-util-guide">
              Guide
            </button>
          )}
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
      </div>

      <div className="hud-brand-group classic-masthead">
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
        {onNavigate && (
          <nav className="classic-quicklinks" aria-label="Quick links" data-testid="classic-quicklinks">
            <button type="button" className="classic-quicklink" onClick={() => onNavigate("hq")}><span aria-hidden="true">🏛</span> HQ</button>
            <button type="button" className="classic-quicklink" onClick={() => onNavigate("live")}><span aria-hidden="true">👥</span> Who&apos;s Online</button>
            <a className="classic-quicklink" href="/"><span aria-hidden="true">🏆</span> Ranks</a>
            <button type="button" className="classic-quicklink" onClick={() => onNavigate("live")}><span aria-hidden="true">⚔</span> Past Attacks</button>
            <button type="button" className="classic-quicklink" onClick={() => onNavigate("bounties")}><span aria-hidden="true">💰</span> Bounties</button>
            <button type="button" className="classic-quicklink" onClick={() => onNavigate("guide")}><span aria-hidden="true">📖</span> Guide</button>
          </nav>
        )}
      </div>

      {/* Classic stat strip (utility bar, stat boxes, logo header). DOM order puts the stat boxes first. */}
      <div className="hud-metrics classic-statstrip" data-local-stats={hideLocalStats ? "hidden" : undefined}>
        {!hideLocalStats && (<>
        <button
          type="button"
          className="profile-switch-btn"
          onClick={onOpenProfiles}
          title="Switch or manage syndicate profiles"
        >
          <span className="classic-stat-label">Syndicate</span>
          <span className="profile-dot" />
          <span><BoostName view={view} id={view.myEnterprise.id} name={view.myEnterprise.name} showTimer /></span>
          <span
            className={`hud-rank-chip t${myRank.tier}`}
            title={`Tier ${myRank.tier} · ${myRank.name} (Effective Power: ${view.myEffectivePower})`}
          >
            T{myRank.tier}
          </span>
          <span style={{ opacity: 0.72, fontSize: "0.72rem" }}>({profileCount}) ▾</span>
          <span className="classic-stat-sub">Power {chainPending ? "—" : view.myEffectivePower.toLocaleString()}</span>
        </button>

        <div className="hud-pill emerald" title="Your Testnet USDC Vault Balance (unlocked + locked)">
          <VaultArt size={15} />
          <span style={{ opacity: 0.75, fontSize: "0.72rem" }}>Vault</span>
          <span data-testid="hud-vault-total">{chainPending ? "—" : formatUsdc((cashView ?? view).myEnterprise.cash)}</span>
          <span className="classic-stat-sub">{chainPending ? "" : `${formatUsdc((cashView ?? view).myUnlockedCash)} unlocked · ${formatUsdc((cashView ?? view).myEnterprise.lockedCash)} locked`}</span>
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

        <div className="classic-stat-turns"><span className="classic-stat-label">Turns</span><HudTurns view={turnsView ?? view} /></div>

        <div
          className={`hud-pill hud-shield-pill ${view.myProtectionActive ? "emerald" : "crimson"}`}
          title="12-hour New Syndicate Protection"
        >
          <span className="classic-stat-label">Shield</span>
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
          <span className="classic-stat-label">City</span>
          <span className="presence-dot online" aria-hidden="true" />
          <span>{onlineCount} Online</span>
        </button>

        <div className="hud-pill hud-round-pill" title="72-hour Round Clock">
          <span className="classic-stat-label">Round #{view.roundId}</span>
          <ClockArt size={14} />
          <span>{roundRemaining > 0 ? formatDuration(roundRemaining) : "Ended"}</span>
        </div>

      </div>
    </header>
  );
};
