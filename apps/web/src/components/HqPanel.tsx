import { LEGACY_V1_CONTRACT_ID, TESTNET_MANIFEST } from "../engine/testnet";
import { isJudgesPath } from "../engine/judgesDemo";
import React, { useState } from "react";
import { formatDuration, formatUsdc, ONE_USDC } from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";
import type { PageKey } from "../engine/router";
import { ShieldArt, VaultArt } from "./Icons";
import { HqTurnRegen } from "./TurnRegen";
import { HomeSummary } from "./HomeSummary";
import { shortenAddress, walletModeLabel, type WalletSession } from "../engine/wallet";
import {
  ROUND_LIMIT_LABEL,
  clampDeposit,
  formatUsdcShort,
  isCapReached,
  remainingRoom,
} from "../engine/depositCap";

interface HqPanelProps {
  view: FogOfWarView;
  nextMoveDismissed: boolean;
  onDismissNextMove: () => void;
  onDeposit: (amount: bigint) => void;
  onWithdraw: (amount: bigint) => void;
  onLock: (amount: bigint) => void;
  onNavigate: (page: PageKey) => void;
  wallet: WalletSession;
  onOpenWallet: () => void;
  /** Website-only round deposit cap (omitted in the judges demo). */
  depositCap?: { deposited: bigint; roundId: number } | null;
  /** Hide the wallet chip when signed in with Google. */
  hideWalletChip?: boolean;
  custodialWalletBalance?: bigint | null;
  chainPending?: boolean;
  /**
   * Live play: the signed-in player's own on-chain activity from /api/auth?feed=1.
   * When provided (including an empty list) it replaces the local practice log, which is
   * blanked for live players so demo entries never leak.
   */
  liveActivity?: { id: string; timestamp: number; kind: string; title: string; detail: string }[] | null;
}

const VAULT_PRESETS = [
  { label: "$10", amount: 10n * ONE_USDC },
  { label: "$25 ★", amount: 25n * ONE_USDC },
  { label: "$50", amount: 50n * ONE_USDC },
];

export const HqPanel: React.FC<HqPanelProps> = ({
  view,
  nextMoveDismissed,
  onDismissNextMove,
  onDeposit,
  onWithdraw,
  onLock,
  onNavigate,
  wallet,
  onOpenWallet,
  depositCap,
  hideWalletChip,
  custodialWalletBalance,
  chainPending,
  liveActivity,
}) => {
  const [selectedAmt, setSelectedAmt] = useState<bigint>(25n * ONE_USDC);
  const [legacyStatus, setLegacyStatus] = useState<string | null>(null);
  const [legacyUnlocked, setLegacyUnlocked] = useState<bigint | null>(null);
  const [legacyBusy, setLegacyBusy] = useState(false);

  const checkLegacyV1 = async () => {
    setLegacyBusy(true);
    setLegacyStatus(null);
    try {
      const res = await fetch("/api/custodial?legacy_v1=1", { credentials: "same-origin" });
      if (!res.ok) {
        setLegacyStatus("Sign in with Google to check custodial v1 balance, or withdraw via Stellar CLI / Freighter.");
        return;
      }
      const d = (await res.json()) as { unlocked_stroops?: string };
      const amt = d.unlocked_stroops && /^\d+$/.test(d.unlocked_stroops) ? BigInt(d.unlocked_stroops) : 0n;
      setLegacyUnlocked(amt);
      setLegacyStatus(amt > 0n ? `Found ${formatUsdc(amt)} unlocked in retired v1 vault.` : "No unlocked Testnet USDC in retired v1 vault.");
    } catch {
      setLegacyStatus("Could not check retired v1 vault right now.");
    } finally {
      setLegacyBusy(false);
    }
  };

  const withdrawLegacyV1 = async () => {
    if (!legacyUnlocked || legacyUnlocked <= 0n) return;
    setLegacyBusy(true);
    setLegacyStatus(null);
    try {
      const res = await fetch("/api/custodial", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "withdraw_cash",
          legacy_v1: true,
          params: { amount: legacyUnlocked.toString() },
          idempotency_key: "legacy_v1_wd_" + Date.now(),
        }),
      });
      const d = (await res.json()) as { tx_hash?: string; error?: string };
      if (!res.ok) {
        setLegacyStatus(d.error ?? "Legacy v1 withdrawal failed.");
        return;
      }
      setLegacyUnlocked(0n);
      setLegacyStatus(d.tx_hash ? `Withdrawn from v1 (tx ${d.tx_hash.slice(0, 10)}…).` : "Withdrawn from v1 vault.");
    } catch {
      setLegacyStatus("Legacy v1 withdrawal failed.");
    } finally {
      setLegacyBusy(false);
    }
  };
  const ent = view.myEnterprise;
  const capActive = Boolean(depositCap);
  const depositedThisRound = depositCap ? depositCap.deposited : 0n;
  const capReached = capActive && isCapReached(depositedThisRound);
  const depositAmt = capActive ? clampDeposit(depositedThisRound, selectedAmt) : selectedAmt;
  const roundEnded = view.now >= view.roundEnd;
  const shieldLeft = Math.max(0, ent.protectionUntil - view.now);
  const floorActive = view.myEffectivePower > view.myPowerRating;

  const totalUnits = ent.hitmen + ent.thugs + ent.bodyguards;
  const hasHired = totalUnits > 0;
  const hasScouted = view.directory.some((d) => !d.isSelf && Boolean(d.intel));
  const hasRaided = ent.wins + ent.losses > 0;

  const nextStep: {
    stepNum: number;
    title: string;
    detail: string;
    cta: string;
    target: PageKey;
  } = !hasHired
    ? {
        stepNum: 1,
        title: "Hire your first crew",
        detail: "Spend turns + $0.10 USDC per unit to build attack and defense power while your 12h shield is up.",
        cta: "Hire Crew →",
        target: "crew",
      }
    : !hasScouted
    ? {
        stepNum: 2,
        title: "Scout a rival through the fog of war",
        detail: "Pay a small USDC fee (0 turns, keeps your shield) to reveal a rival's defense and exact vault balance.",
        cta: "Scout Rivals →",
        target: "rivals",
      }
    : !hasRaided
    ? {
        stepNum: 3,
        title: "Launch your first raid",
        detail: "Pick Drive-by (safest), Hack, or Invade HQ to steal rival USDC — or hunt the disguised Bot Thief jackpot.",
        cta: "Launch Raid →",
        target: "rivals",
      }
    : {
        stepNum: 3,
        title: "Keep growing your syndicate",
        detail: "Run Bounties (2 turns + $0.50, once per 24h) for extra turns or +15% attack/defense perks, reinforce your crew, and watch the 72h round clock.",
        cta: "View Bounties →",
        target: "bounties",
      };

  // Show clean player-focused activity (filter out internal system/clock chatter)
  const playerEvents: { id: string; title: string; detail: string }[] = liveActivity
    ? liveActivity.slice(0, 8)
    : view.visibleLogs.filter(
        (ev) => !ev.title.startsWith("Clock Advanced") && !ev.title.startsWith("New Round")
      );
  const activityEmptyText = liveActivity
    ? "No on-chain activity yet. Your raids, hires, scouts, bounties, and vault moves will show here."
    : "No activity yet — hire your first crew or scout a rival to begin.";

  return (
    <div className="panel-grid">
      {/* Classic Noir Remastered Hero Banner */}
      <section className="hq-hero-banner span-12" aria-label="mobsters-enterprise Syndicate Banner">
        <img
          src="/art/hero-banner.jpg"
          alt="mobsters-enterprise — classic noir syndicate artwork"
          className="hq-hero-img"
        />
        <div className="hq-hero-scrim" aria-hidden="true" />
        <div className="hq-hero-content">
          <div className="hq-hero-brand">
            <span className="hq-hero-eyebrow">STELLAR SOROBAN · TESTNET · TEST USDC</span>
            <h1 className="hq-hero-wordmark">
              <span className="wordmark-silver">mobsters-</span>
              <span className="wordmark-crimson">enterprise</span>
            </h1>
            <p className="hq-hero-tagline">
              Commanding <strong>{ent.name}</strong> · Fog-of-War Raids &amp; Disguised Bot Thief Jackpot
            </p>
          </div>
          <div className="hq-hero-status">
            {!hideWalletChip && (
            <button
              type="button"
              className={`hq-hero-chip hq-wallet-chip ${wallet.connected ? "emerald" : ""}`}
              onClick={onOpenWallet}
              data-testid="hq-wallet-badge"
              title={wallet.connected ? `${walletModeLabel(wallet)} · linked to Live Sync` : "Connect your Stellar wallet"}
            >
              {wallet.connected && wallet.publicKey ? (
                <>
                  <span className="presence-dot online" aria-hidden="true" /> Wallet{" "}
                  <span className="mono">{shortenAddress(wallet.publicKey)}</span>
                </>
              ) : (
                "Connect Wallet"
              )}
            </button>
            )}
            <span className={`hq-hero-chip ${view.myProtectionActive ? "emerald" : "crimson"}`}>
              {view.finalShieldsDown
                ? "Shields down: final 24h"
                : view.myProtectionActive ? `Shield ${formatDuration(shieldLeft)}` : "Exposed"}
            </span>
          </div>
        </div>
      </section>

      <HomeSummary view={view} pending={chainPending} />

      {/* Guided Next Move Banner */}
      {!nextMoveDismissed && (
        <section className="card gold-border span-12 next-move-card" aria-label="Next Move Guide">
          <div className="next-move-top">
            <div>
              <div className="guide-kicker">Next Move · Step {nextStep.stepNum} of 3</div>
              <h2 className="next-move-title">{nextStep.title}</h2>
              <p className="card-sub" style={{ margin: "4px 0 0" }}>
                {nextStep.detail}
              </p>
            </div>
            <div className="next-move-actions">
              <button
                type="button"
                className="btn btn-gold"
                onClick={() => onNavigate(nextStep.target)}
              >
                {nextStep.cta}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => onNavigate("guide")}
              >
                How to Play
              </button>
              <button
                type="button"
                className="next-move-dismiss"
                onClick={onDismissNextMove}
                aria-label="Dismiss Next Move guide"
                title="Dismiss guide"
              >
                Dismiss ✕
              </button>
            </div>
          </div>

          <div className="next-move-steps">
            <button
              type="button"
              className={`step-chip ${hasHired ? "done" : nextStep.stepNum === 1 ? "current" : ""}`}
              onClick={() => onNavigate("crew")}
            >
              <span>{hasHired ? "✓" : "1"}</span>
              <span>Hire your first crew</span>
            </button>
            <button
              type="button"
              className={`step-chip ${hasScouted ? "done" : nextStep.stepNum === 2 ? "current" : ""}`}
              onClick={() => onNavigate("rivals")}
            >
              <span>{hasScouted ? "✓" : "2"}</span>
              <span>Scout a rival</span>
            </button>
            <button
              type="button"
              className={`step-chip ${hasRaided ? "done" : nextStep.stepNum === 3 ? "current" : ""}`}
              onClick={() => onNavigate("rivals")}
            >
              <span>{hasRaided ? "✓" : "3"}</span>
              <span>Launch a raid</span>
            </button>
          </div>
        </section>
      )}

      {/* Your USDC Vault */}
      <section className="card gold-border span-7">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <VaultArt size={20} /> Your USDC Vault
            </h2>
            <div className="card-sub">
              Deposit USDC to play or withdraw unlocked cash anytime.
            </div>
          </div>
          {roundEnded && <span className="tag gold">Round Ended</span>}
        </div>

        <div className="stat-row" style={{ marginBottom: 16 }}>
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

        <div className="preset-row" style={{ marginBottom: 12 }}>
          {VAULT_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={`preset-btn ${selectedAmt === p.amount ? "selected" : ""}`}
              onClick={() => setSelectedAmt(p.amount)}
              disabled={capActive && p.amount > remainingRoom(depositedThisRound)}
            >
              {p.label}
            </button>
          ))}
        </div>

        {depositCap && (
          <div className="deposit-cap-note" data-testid="deposit-cap-note">
            {capReached
              ? "You have deposited " + formatUsdcShort(depositCap.deposited) + " this round. The $1,000 round limit resets when a new round starts."
              : "Round deposit room left: " + formatUsdcShort(remainingRoom(depositCap.deposited)) + " of $1,000 (withdrawals do not free up room)."}
          </div>
        )}

        {custodialWalletBalance !== undefined && (
          <div className="deposit-cap-note" data-testid="custodial-wallet-balance">
            {custodialWalletBalance === null
              ? "Testnet wallet balance unavailable."
              : "Available in your Testnet account wallet: " + formatUsdc(custodialWalletBalance) + ". Depositing moves Test USDC from this wallet into your syndicate vault."}
          </div>
        )}

        <div className="hq-vault-actions">
          <button
            type="button"
            className="btn btn-gold"
            disabled={roundEnded || ent.settled || capReached || depositAmt <= 0n || (typeof custodialWalletBalance === "bigint" && depositAmt > custodialWalletBalance)}
            onClick={() => {
              if (capReached || depositAmt <= 0n) return;
              onDeposit(depositAmt);
            }}
            data-testid="deposit-btn"
          >
            {capReached ? ROUND_LIMIT_LABEL : typeof custodialWalletBalance === "bigint" && depositAmt > custodialWalletBalance ? "Not enough Test USDC in your wallet" : "Deposit " + formatUsdc(depositAmt)}
          </button>
          <button
            type="button"
            className="btn btn-emerald"
            disabled={view.myUnlockedCash < selectedAmt}
            onClick={() => onWithdraw(selectedAmt)}
          >
            Withdraw {formatUsdc(selectedAmt)}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={roundEnded || ent.settled || (custodialWalletBalance !== undefined && ent.lockedCash >= ent.cash / 2n)}
            onClick={() => onLock(ent.cash / 2n)}
            title="Lock 50% of your vault. On Testnet, locked funds remain locked until the round is settled."
          >
            Lock 50%
          </button>
        </div>

        {!isJudgesPath() && TESTNET_MANIFEST.contractId !== LEGACY_V1_CONTRACT_ID && (
          <details style={{ marginTop: 14, fontSize: 12, color: "var(--text-dim)" }}>
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>
              Legacy v1 Vault (retired contract withdraw)
            </summary>
            <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <button type="button" className="btn btn-ghost" disabled={legacyBusy} onClick={checkLegacyV1}>
                Check v1 Balance
              </button>
              {legacyUnlocked !== null && legacyUnlocked > 0n && (
                <button type="button" className="btn btn-emerald" disabled={legacyBusy} onClick={withdrawLegacyV1}>
                  Withdraw {formatUsdc(legacyUnlocked)} from v1
                </button>
              )}
              <a
                href={`https://stellar.expert/explorer/testnet/contract/${LEGACY_V1_CONTRACT_ID}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "var(--gold)" }}
              >
                Retired v1 Contract ↗
              </a>
            </div>
            {legacyStatus && <div style={{ marginTop: 6 }}>{legacyStatus}</div>}
          </details>
        )}
      </section>

      {/* Your Crew & Shield Summary */}
      <section className="card span-5 hq-crew-status-card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Your Crew &amp; Shield</h2>
            <div className="card-sub">
              {ent.name} · {ent.losses} lost
            </div>
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("crew")}>
            Hire →
          </button>
        </div>

        <div className="hq-rank-strip" aria-label="Syndicate Rank">
          <div className="hq-rank-left">
            <span className="hq-rank-power">
              Power {view.myPowerRating.toLocaleString()}
              {floorActive
                ? ` · Floor ${view.myEffectivePower.toLocaleString()} (Peak ${view.myPeakPower.toLocaleString()})`
                : ""}
            </span>
          </div>
          <span className="hq-rank-hint">±1 tier raid range · punch up anytime</span>
        </div>

        <div className="stat-row" style={{ marginBottom: 12 }}>
          <div className="stat-box">
            <div className="stat-label">Attack Power</div>
            <div className="stat-value crimson">{view.myAttackPower}</div>
          </div>
        </div>

        <div className="stat-row" style={{ marginBottom: 12 }}>
          <div className="stat-box">
            <div className="stat-label">Thugs</div>
            <div className="stat-value">{ent.thugs}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Hitmen</div>
            <div className="stat-value">{ent.hitmen}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Bodyguards</div>
            <div className="stat-value">{ent.bodyguards}</div>
          </div>
        </div>

        <HqTurnRegen view={view} />

        <div className={`shield-banner ${view.myProtectionActive ? "protected" : "exposed"}`}>
          <ShieldArt size={18} />
          <div>
            <strong>
              {view.finalShieldsDown
                ? "Shields down: final 24h"
                : view.myProtectionActive
                ? `12h Shield Active (${formatDuration(shieldLeft)} left)`
                : "Shield Dropped — Open to Raids"}
            </strong>
            <div className="card-sub">
              {view.finalShieldsDown
                ? "The final 24 hours of the round are underway. New-player shields no longer block raids, so anyone can be raided. Syndicate Rank protection still applies."
                : view.myProtectionActive
                ? "Nobody can raid you. Ends early only if you attack someone."
                : "Keep Bodyguards stocked to protect your vault."}
            </div>
          </div>
        </div>
      </section>

      {/* Recent Activity */}
      <section className="card span-12">
        <div className="card-header">
          <div>
            <h2 className="card-title">Recent Activity</h2>
            <div className="card-sub">Your latest vault, crew, scout, bounty, and raid updates.</div>
          </div>
        </div>
        <div className="log-list">
          {playerEvents.length === 0 ? (
            <div className="card-sub">{activityEmptyText}</div>
          ) : (
            playerEvents.slice(0, 8).map((ev) => (
              <div key={ev.id} className="log-item">
                <span className="log-badge">{ev.title}</span>
                <span>{ev.detail}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
