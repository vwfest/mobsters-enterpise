import React, { useEffect, useMemo, useState } from "react";
import { BountiesPanel } from "./components/BountiesPanel";
import { ChainProofPanel } from "./components/ChainProofPanel";
import { CrewPanel } from "./components/CrewPanel";
import { FloatingHud } from "./components/FloatingHud";
import { FloatingToasts, type ToastItem } from "./components/FloatingToasts";
import { HqPanel } from "./components/HqPanel";
import { SkylineBannerArt } from "./components/Icons";
import { MobileDock, type TabKey } from "./components/MobileDock";
import { ProfileModal } from "./components/ProfileModal";
import { TargetsPanel } from "./components/TargetsPanel";
import {
  formatUsdc,
  PROJECT_NAME,
  type AttackMethod,
  type BountyReward,
  type UnitType,
} from "./engine/constants";
import {
  advanceTime,
  attackEnterprise,
  claimBounty,
  createInitialWorld,
  createProfile,
  deleteProfile,
  depositCash,
  getFogOfWarView,
  hireUnits,
  lockCash,
  scoutEnterprise,
  settleProfile,
  startNewRound,
  switchProfile,
  withdrawCash,
  type GameWorld,
  type UnitForce,
} from "./engine/gameEngine";
import { loadWorld, saveWorld } from "./engine/storage";

const DESKTOP_TABS: Array<{ id: TabKey; label: string }> = [
  { id: "hq", label: "🏛 HQ & Vault" },
  { id: "crew", label: "🎯 Hire Crew" },
  { id: "targets", label: "👁 Targets & Scout" },
  { id: "bounties", label: "💰 Bounties" },
  { id: "chain", label: "⛓ Testnet Proof" },
];

export const App: React.FC = () => {
  const [world, setWorld] = useState<GameWorld>(() => loadWorld());
  const [activeTab, setActiveTab] = useState<TabKey>("hq");
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    saveWorld(world);
  }, [world]);

  const view = useMemo(() => getFogOfWarView(world), [world]);
  const playableProfiles = useMemo(
    () =>
      world.enterpriseOrder
        .map((id) => world.enterprises[id])
        .filter((e) => Boolean(e && e.isPlayable)),
    [world]
  );

  const pushToast = (kind: ToastItem["kind"], title: string, detail: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [{ id, kind, title, detail }, ...prev].slice(0, 3));
  };

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const runAction = (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      pushToast("danger", "Action Blocked", err instanceof Error ? err.message : "Operation failed.");
    }
  };

  return (
    <div className="app-shell">
      <FloatingHud
        view={view}
        profileCount={playableProfiles.length}
        onOpenProfiles={() => setProfileModalOpen(true)}
      />

      <FloatingToasts toasts={toasts} onDismiss={dismissToast} />

      <section className="hero-banner">
        <SkylineBannerArt className="hero-skyline" />
        <div className="hero-content">
          <div className="hero-kicker">Stellar Soroban · Real USDC Strategy</div>
          <h1 className="hero-heading">
            {view.myEnterprise.name} — {PROJECT_NAME}
          </h1>
          <p className="hero-copy">
            25 turns every 10 minutes (cap 1,500) · 24h shield · Fog-of-war scouting · 3% city siphon feeding a disguised rival jackpot.
          </p>
        </div>
        <div className="hero-actions">
          <button
            type="button"
            className="btn btn-gold"
            onClick={() => setProfileModalOpen(true)}
          >
            Switch Profile ({playableProfiles.length})
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setActiveTab("targets")}
          >
            Scout &amp; Raid
          </button>
        </div>
      </section>

      <nav className="desktop-tabs" aria-label="Game Navigation">
        {DESKTOP_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab-btn ${activeTab === t.id ? "active" : ""}`}
            onClick={() => setActiveTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main>
        {activeTab === "hq" && (
          <HqPanel
            view={view}
            onDeposit={(amt) =>
              runAction(() => {
                setWorld((w) => depositCash(w, w.activeProfileId, amt));
                pushToast("success", "Vault Deposited", `Added ${formatUsdc(amt)} to your vault.`);
              })
            }
            onWithdraw={(amt) =>
              runAction(() => {
                setWorld((w) => withdrawCash(w, w.activeProfileId, amt));
                pushToast("success", "USDC Withdrawn", `Withdrew ${formatUsdc(amt)} unlocked USDC.`);
              })
            }
            onLock={(amt) =>
              runAction(() => {
                setWorld((w) => lockCash(w, w.activeProfileId, amt));
                pushToast("info", "Vault Lock Updated", `Locked balance set to ${formatUsdc(amt)}.`);
              })
            }
            onAdvanceTime={(secs) =>
              runAction(() => {
                setWorld((w) => advanceTime(w, secs));
                pushToast("info", "Clock Advanced", "Turn regeneration & shields updated.");
              })
            }
            onSettle={() =>
              runAction(() => {
                let payout = 0n;
                setWorld((w) => {
                  const res = settleProfile(w, w.activeProfileId);
                  payout = res.payout;
                  return res.world;
                });
                pushToast("gold", "Round Settled", `Final payout of ${formatUsdc(payout)} released.`);
              })
            }
            onNewRound={() =>
              runAction(() => {
                setWorld((w) => startNewRound(w));
                pushToast("gold", "New 72h Round Started", "Fresh vaults, shields, and hidden Bot Thief spawned.");
              })
            }
          />
        )}

        {activeTab === "crew" && (
          <CrewPanel
            view={view}
            onHire={(unit: UnitType, qty: number) =>
              runAction(() => {
                setWorld((w) => hireUnits(w, w.activeProfileId, unit, qty));
                pushToast("success", "Crew Hired", `Added x${qty} ${unit} to your garrison (3% siphon routed).`);
              })
            }
          />
        )}

        {activeTab === "targets" && (
          <TargetsPanel
            view={view}
            onScout={(targetId, feeUsdc) =>
              runAction(() => {
                const { world: nextWorld, outcome } = scoutEnterprise(
                  world,
                  world.activeProfileId,
                  targetId,
                  feeUsdc
                );
                setWorld(nextWorld);
                if (outcome.succeeded && outcome.intel) {
                  pushToast(
                    "success",
                    "Scout Intel Secured",
                    `DEF ${outcome.intel.defensePower} · Vault ${formatUsdc(outcome.intel.cash)} (Scout survived)`
                  );
                } else {
                  pushToast(
                    "danger",
                    "Scout Captured!",
                    `Full ${formatUsdc(outcome.feePaid)} fee transferred to target.`
                  );
                }
              })
            }
            onAttack={(targetId: string, method: AttackMethod, force: UnitForce) =>
              runAction(() => {
                const { world: nextWorld, outcome } = attackEnterprise(
                  world,
                  world.activeProfileId,
                  targetId,
                  method,
                  force
                );
                setWorld(nextWorld);
                if (outcome.jackpotPayout > 0n) {
                  pushToast(
                    "gold",
                    "BOT THIEF JACKPOT!",
                    `Looted ${formatUsdc(outcome.cashStolen)} + ${formatUsdc(outcome.jackpotPayout)} bonus jackpot!`
                  );
                } else if (outcome.attackerWon) {
                  pushToast(
                    "success",
                    "Raid Victorious",
                    `Stole ${formatUsdc(outcome.cashStolen)} USDC and uncovered post-raid intel.`
                  );
                } else {
                  pushToast(
                    "danger",
                    "Raid Repelled",
                    "Defender held the line. Casualties taken, no intel gained."
                  );
                }
              })
            }
          />
        )}

        {activeTab === "bounties" && (
          <BountiesPanel
            view={view}
            onClaimBounty={(reward: BountyReward) =>
              runAction(() => {
                setWorld((w) => claimBounty(w, w.activeProfileId, reward));
                pushToast(
                  reward === "usdc" ? "gold" : "success",
                  "Bounty Completed",
                  reward === "usdc"
                    ? "Collected $2.00 real USDC from the segregated bounty pool."
                    : "Queued +3 bonus turns for your next 10-minute cycle."
                );
              })
            }
          />
        )}

        {activeTab === "chain" && <ChainProofPanel />}
      </main>

      <MobileDock activeTab={activeTab} onSelect={setActiveTab} />

      <ProfileModal
        open={profileModalOpen}
        profiles={playableProfiles}
        activeProfileId={world.activeProfileId}
        onClose={() => setProfileModalOpen(false)}
        onSwitch={(id) =>
          runAction(() => {
            setWorld((w) => switchProfile(w, id));
            pushToast("info", "Profile Switched", "Fog-of-war intel isolated to active syndicate.");
          })
        }
        onCreate={(name, depositUsdc) =>
          runAction(() => {
            setWorld((w) => createProfile(w, name, depositUsdc));
            pushToast("success", "Syndicate Created", `Founded with ${formatUsdc(depositUsdc)} USDC vault.`);
          })
        }
        onDelete={(id) =>
          runAction(() => {
            setWorld((w) => deleteProfile(w, id));
            pushToast("info", "Profile Removed", "Vault refunded and 1:1 solvency preserved.");
          })
        }
        onResetWorld={() => {
          setWorld(createInitialWorld());
          pushToast("gold", "Sandbox Reset", "Fresh Round #1 initialized.");
        }}
      />
    </div>
  );
};
