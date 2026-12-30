import { RaidAlerts } from "./components/RaidAlerts";
import { clearJudgesAlerts, collectRaidAlerts } from "./engine/raidAlerts";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BountiesPanel } from "./components/BountiesPanel";
import { CrewPanel } from "./components/CrewPanel";
import { DemoProofDrawer } from "./components/DemoProofDrawer";
import { FloatingHud } from "./components/FloatingHud";
import { FloatingToasts, pushToastItem, type ToastItem } from "./components/FloatingToasts";
import { GuidePanel } from "./components/GuidePanel";
import { HqPanel } from "./components/HqPanel";
import { LegalPages } from "./components/LegalPages";
import { LiveActivityPanel } from "./components/LiveActivityPanel";
import { MobileDock } from "./components/MobileDock";
import { ProfileModal } from "./components/ProfileModal";
import { TargetsPanel } from "./components/TargetsPanel";
import { TermsBanner } from "./components/TermsBanner";
import { WalletModal } from "./components/WalletModal";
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
  syncRealTime,
  withdrawCash,
  computeRankTier,
  type GameWorld,
  type UnitForce,
} from "./engine/gameEngine";
import {
  fetchRemoteAttacks,
  fetchRemotePresence,
  mergeAttackHistory,
  mergeRemotePresenceIntoView,
  postAttackRecord,
  postPresenceHeartbeat,
  REMOTE_SYNC_INTERVAL_MS,
  type RemotePresencePlayer,
  type SyncStatus,
} from "./engine/liveSync";
import type { AttackHistoryEntry } from "./engine/attackHistory";
import {
  formatHash,
  isLegalPage,
  parseHash,
  type GameplayPageKey,
  type PageKey,
} from "./engine/router";
import {
  acceptTerms,
  hasAcceptedTerms,
  isNextMoveDismissed,
  loadWorld,
  saveWorld,
  setNextMoveDismissed,
} from "./engine/storage";
import {
  buildPresenceView,
  loadPresence,
  mergePresence,
  parsePresence,
  PRESENCE_CHANNEL,
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_KEY,
  prunePresence,
  recordHeartbeat,
  type PresenceBeats,
  type PresenceStatus,
} from "./engine/presence";
import { connectFreighter } from "./engine/testnet";
import { JudgesPanel } from "./components/JudgesPanel";
import {
  judgesAdapter, loadJudgesChecklist, loadJudgesWorld,
  resetJudgesDemo, saveJudgesChecklist, saveJudgesWorld, type JudgesStep,
} from "./engine/judgesDemo";
import {
  aliasWalletSelf,
  bindAttackIdsToWallet,
  clearWalletSession,
  linkPublicAddress,
  liveSyncPlayerId,
  loadWalletSession,
  saveWalletSession,
  sessionFromFreighter,
  shortenAddress,
  DISCONNECTED_WALLET,
  type WalletSession,
} from "./engine/wallet";

const freshRealTimeWorld = (): GameWorld => syncRealTime(createInitialWorld(), Date.now());

const DESKTOP_TABS: Array<{ id: GameplayPageKey; label: string }> = [
  { id: "hq", label: "🏛 HQ" },
  { id: "crew", label: "🎯 Crew" },
  { id: "rivals", label: "👁 Rivals" },
  { id: "bounties", label: "💰 Bounties" },
  { id: "live", label: "📡 Live" },
  { id: "guide", label: "📖 How to Play" },
];

export const App: React.FC<{ judges?: boolean }> = ({ judges = false }) => {
  const modeStorage = useMemo(() => (judges ? judgesAdapter() : undefined), [judges]);
  const [world, setWorld] = useState<GameWorld>(() =>
    judges ? loadJudgesWorld() : syncRealTime(loadWorld(), Date.now())
  );
  const [judgesSteps, setJudgesSteps] = useState<JudgesStep[]>(() => judges ? loadJudgesChecklist() : []);
  const [targetsVersion, setTargetsVersion] = useState(0);
  const worldRef = useRef(world);
  worldRef.current = world;
  const [activePage, setActivePage] = useState<PageKey>(() =>
    typeof window !== "undefined" ? parseHash(window.location.hash) : "hq"
  );
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [demoDrawerOpen, setDemoDrawerOpen] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState<boolean>(() => judges ? true : hasAcceptedTerms());
  const [nextMoveDismissed, setNextMoveDismissedState] = useState<boolean>(() => judges ? true : isNextMoveDismissed());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [presenceBeats, setPresenceBeats] = useState<PresenceBeats>(() => judges ? {} : loadPresence());
  const [presenceNowMs, setPresenceNowMs] = useState<number>(() => Date.now());
  const [remotePlayers, setRemotePlayers] = useState<RemotePresencePlayer[]>([]);
  const [remoteAttacks, setRemoteAttacks] = useState<AttackHistoryEntry[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("local");
  const [wallet, setWallet] = useState<WalletSession>(() => judges ? DISCONNECTED_WALLET : loadWalletSession());
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [freighterBusy, setFreighterBusy] = useState(false);
  const [freighterError, setFreighterError] = useState<string | null>(null);

  useEffect(() => {
    if (judges) saveJudgesWorld(world);
    else saveWorld(world);
  }, [world, judges]);

  useEffect(() => {
    if (judges && activePage === "live") {
      setJudgesSteps((prev) => prev.includes("history") ? prev : [...prev, "history"]);
    }
  }, [judges, activePage]);
  useEffect(() => {
    if (judges) saveJudgesChecklist(judgesSteps);
  }, [judges, judgesSteps]);

  const completeJudgesStep = (step: JudgesStep) => {
    if (!judges) return;
    setJudgesSteps((prev) => (prev.includes(step) ? prev : [...prev, step]));
  };

  useEffect(() => {
    const tick = () => {
      const realMs = Date.now();
      setWorld((w) => syncRealTime(w, realMs));
    };
    const timer = window.setInterval(tick, 1000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, []);

  // Live presence: heartbeat the active profile, sync across tabs via BroadcastChannel + storage events.
  useEffect(() => {
    if (judges) return;
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") channel = new BroadcastChannel(PRESENCE_CHANNEL);
    } catch {
      channel = null;
    }
    const beat = () => {
      const nowMs = Date.now();
      setPresenceNowMs(nowMs);
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        setPresenceBeats((prev) => mergePresence(prev, loadPresence()));
        return;
      }
      const beats = recordHeartbeat(worldRef.current.activeProfileId, nowMs);
      setPresenceBeats((prev) => mergePresence(prev, beats));
      try {
        channel?.postMessage({ type: "presence" });
      } catch {
        // Channel closed; storage events still sync.
      }
    };
    beat();
    const timer = window.setInterval(beat, PRESENCE_HEARTBEAT_MS);
    const onStorage = (e: StorageEvent) => {
      if (e.key === PRESENCE_KEY || e.key === null) {
        setPresenceBeats((prev) => mergePresence(prev, parsePresence(e.newValue ?? "")));
        setPresenceNowMs(Date.now());
      }
    };
    const onMessage = () => {
      setPresenceBeats((prev) => mergePresence(prev, loadPresence()));
      setPresenceNowMs(Date.now());
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") beat();
    };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    channel?.addEventListener("message", onMessage);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
      channel?.removeEventListener("message", onMessage);
      channel?.close();
    };
  }, [world.activeProfileId, judges]);

  // Cross-device Supabase live sync: heartbeat + poll presence & past attacks every 30s.
  useEffect(() => {
    if (judges) return;
    let cancelled = false;
    const syncRemote = async () => {
      const currentWorld = worldRef.current;
      const activeEnt = currentWorld.enterprises[currentWorld.activeProfileId];
      const networkMode = "sandbox" as const;

      const [hbRes, presRes, atkRes] = await Promise.all([
        activeEnt
          ? postPresenceHeartbeat({
              player_id: liveSyncPlayerId(activeEnt.id, walletRef.current),
              enterprise_name: activeEnt.name,
              rank_tier: computeRankTier(activeEnt),
              network_mode: networkMode,
            })
          : Promise.resolve({ ok: false, mode: "local" as SyncStatus }),
        fetchRemotePresence(),
        fetchRemoteAttacks(currentWorld.now - Math.floor(Date.now() / 1000)),
      ]);

      if (cancelled) return;
      const isLive = hbRes.mode === "live" || presRes.mode === "live" || atkRes.mode === "live";
      setSyncStatus(isLive ? "live" : "local");
      if (presRes.players.length > 0 || isLive) {
        setRemotePlayers(presRes.players);
      }
      if (atkRes.attacks.length > 0 || isLive) {
        setRemoteAttacks(atkRes.attacks);
      }
    };

    void syncRemote();
    const remoteTimer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void syncRemote();
    }, REMOTE_SYNC_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(remoteTimer);
    };
  }, [world.activeProfileId, wallet.connected, wallet.publicKey, judges]);

  useEffect(() => {
    const onHashChange = () => {
      setActivePage(parseHash(window.location.hash));
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = useCallback((page: PageKey) => {
    setActivePage(page);
    if (typeof window !== "undefined") {
      const nextHash = formatHash(page);
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, "", nextHash);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  const handleAcceptTerms = () => {
    acceptTerms(modeStorage);
    setTermsAccepted(true);
  };

  const handleDismissNextMove = () => {
    setNextMoveDismissed(true, modeStorage);
    setNextMoveDismissedState(true);
  };

  const view = useMemo(() => getFogOfWarView(world), [world]);
  const presence = useMemo(() => {
    const localView = buildPresenceView(world, prunePresence(presenceBeats, world), presenceNowMs);
    return mergeRemotePresenceIntoView(
      localView,
      aliasWalletSelf(remotePlayers, world.activeProfileId, wallet),
      presenceNowMs,
      world.activeProfileId
    );
  }, [world, presenceBeats, presenceNowMs, remotePlayers, wallet]);

  const mergedAttackHistory = useMemo(
    () => mergeAttackHistory(world.attackHistory ?? [], remoteAttacks),
    [world.attackHistory, remoteAttacks]
  );
  const presenceById = useMemo(() => {
    const map: Record<string, PresenceStatus> = {};
    for (const p of presence.entries) map[p.id] = p.status;
    return map;
  }, [presence]);

  const raidAlerts = useMemo(() => collectRaidAlerts({
    mode: judges ? "judges" : "play",
    world,
    remote: judges ? [] : remoteAttacks,
    live: !judges && syncStatus === "live",
    liveId: judges ? undefined : liveSyncPlayerId(world.activeProfileId, wallet),
  }), [judges, world.activeProfileId, world.attackHistory, remoteAttacks, syncStatus, wallet]);

  const playableProfiles = useMemo(
    () =>
      world.enterpriseOrder
        .map((id) => world.enterprises[id])
        .filter((e) => Boolean(e && e.isPlayable)),
    [world]
  );

  const pushToast = (kind: ToastItem["kind"], title: string, detail: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => pushToastItem(prev, { id, kind, title, detail }));
  };

  // Auto-dismiss toasts so they never keep covering action buttons (e.g. Launch Raid on phones).
  useEffect(() => {
    if (toasts.length === 0) return;
    const timer = window.setTimeout(() => {
      setToasts((prev) => prev.slice(0, -1));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toasts]);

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

  const handleConnectFreighter = async () => {
    if (judges) return;
    setFreighterBusy(true);
    setFreighterError(null);
    try {
      const result = await connectFreighter();
      const session = sessionFromFreighter(result);
      if (!session) {
        setFreighterError(
          result.error && !/secret/i.test(result.error)
            ? result.error
            : "Freighter did not return a valid public Stellar address (G…)."
        );
        return;
      }
      saveWalletSession(session);
      setWallet(session);
      pushToast("success", "Wallet Connected", `${shortenAddress(session.publicKey)} linked to Live Sync.`);
    } finally {
      setFreighterBusy(false);
    }
  };

  const handleLinkPublicAddress = (raw: string): { ok: boolean; error?: string } => {
    if (judges) return { ok: false, error: "Wallets are not used in the judges demo." };
    const { session, check } = linkPublicAddress(raw);
    if (!session || !check.ok) {
      return { ok: false, error: check.ok ? "Could not link that address." : check.error };
    }
    setWallet(session);
    setFreighterError(null);
    pushToast("success", "Wallet Linked", `${shortenAddress(session.publicKey)} linked to Live Sync.`);
    return { ok: true };
  };

  const handleDisconnectWallet = () => {
    if (judges) return;
    clearWalletSession();
    setWallet(DISCONNECTED_WALLET);
    setFreighterError(null);
    pushToast("gold", "Wallet Disconnected", "Live Sync now uses this browser's local syndicate id.");
  };

  const openWalletModal = () => {
    if (judges) return;
    setFreighterError(null);
    setWalletModalOpen(true);
  };

  const resetJudges = () => {
    const fresh = resetJudgesDemo();
    clearJudgesAlerts();
    worldRef.current = fresh;
    setWorld(fresh);
    setJudgesSteps([]);
    setToasts([]);
    setProfileModalOpen(false);
    setDemoDrawerOpen(false);
    setTargetsVersion((v) => v + 1);
    navigate("hq");
  };

  return (
    <div className={judges ? "app-shell judges-mode" : "app-shell"}>
      {judges && (
        <JudgesPanel
          view={view}
          completed={judgesSteps}
          onComplete={completeJudgesStep}
          onGo={navigate}
          onReset={resetJudges}
          onOpenProof={() => setDemoDrawerOpen(true)}
        />
      )}
      <FloatingHud
        view={view}
        profileCount={playableProfiles.length}
        onOpenProfiles={() => setProfileModalOpen(true)}
        onOpenDemoDrawer={() => setDemoDrawerOpen(true)}
        onGoHome={() => navigate("hq")}
        onlineCount={presence.onlineCount}
        onOpenLive={() => navigate("live")}
        wallet={wallet}
        onOpenWallet={openWalletModal}
        alerts={
          <RaidAlerts
            key={(judges ? "judges" : "play") + ":" + world.activeProfileId + ":" + (judges ? targetsVersion : 0)}
            mode={judges ? "judges" : "play"}
            profileId={world.activeProfileId}
            profileName={view.myEnterprise.name}
            alerts={raidAlerts}
            now={view.now}
            onNewHits={(fresh) => {
              const a = fresh[0];
              pushToast(a.won ? "success" : "danger", "Incoming Raid",
                fresh.length === 1
                  ? a.attackerName + " · " + a.method + " · " + (a.won ? "You defended your syndicate." : "Lost " + formatUsdc(a.lost) + " test USDC.")
                  : fresh.length + " new raids targeted your syndicate.");
            }}
          />
        }
      />

      <FloatingToasts toasts={toasts} onDismiss={dismissToast} />

      {!termsAccepted && (
        <TermsBanner onAccept={handleAcceptTerms} onNavigate={navigate} />
      )}

      <nav className="desktop-tabs" aria-label="Main Navigation">
        {DESKTOP_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab-btn ${activePage === t.id ? "active" : ""}`}
            onClick={() => navigate(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main className="page-stage">
        {activePage === "hq" && (
          <HqPanel
            view={view}
            nextMoveDismissed={nextMoveDismissed}
            onDismissNextMove={handleDismissNextMove}
            onNavigate={navigate}
            wallet={wallet}
            onOpenWallet={openWalletModal}
            onDeposit={(amt) =>
              runAction(() => {
                setWorld((w) => depositCash(w, w.activeProfileId, amt));
                pushToast("success", "Deposit Complete", `Added ${formatUsdc(amt)} to your vault.`);
              })
            }
            onWithdraw={(amt) =>
              runAction(() => {
                setWorld((w) => withdrawCash(w, w.activeProfileId, amt));
                pushToast("success", "Withdrawal Complete", `Withdrew ${formatUsdc(amt)} unlocked USDC.`);
              })
            }
            onLock={(amt) =>
              runAction(() => {
                setWorld((w) => lockCash(w, w.activeProfileId, amt));
                pushToast("gold", "Vault Updated", `Locked balance set to ${formatUsdc(amt)}.`);
              })
            }
          />
        )}

        {activePage === "crew" && (
          <CrewPanel
            view={view}
            onHire={(unit: UnitType, qty: number) =>
              runAction(() => {
                if (judges) {
                  const hired = hireUnits(syncRealTime(worldRef.current, Date.now()), worldRef.current.activeProfileId, unit, qty);
                  worldRef.current = hired;
                  setWorld(hired);
                  completeJudgesStep("hire");
                } else {
                  setWorld((w) => hireUnits(w, w.activeProfileId, unit, qty));
                }
                pushToast("success", "Crew Recruited", `Hired ${qty} ${unit}(s).`);
              })
            }
          />
        )}

        {activePage === "rivals" && (
          <TargetsPanel
            key={judges ? targetsVersion : undefined}
            view={view}
            presenceById={presenceById}
            onScout={(targetId: string, fee: bigint) =>
              runAction(() => {
                const current = syncRealTime(worldRef.current, Date.now());
                const res = scoutEnterprise(current, current.activeProfileId, targetId, fee);
                worldRef.current = res.world;
                setWorld(res.world);
                if (res.outcome.succeeded) completeJudgesStep("scout");
                if (res.outcome.succeeded && res.outcome.intel) {
                  pushToast(
                    "success",
                    "Scout Succeeded!",
                    `Intel revealed: DEF ${res.outcome.intel.defensePower} · Vault ${formatUsdc(res.outcome.intel.cash)}.`
                  );
                } else {
                  pushToast(
                    "danger",
                    "Scout Caught!",
                    `Full fee (${formatUsdc(fee)}) transferred to target. No intel revealed.`
                  );
                }
              })
            }
            onAttack={(targetId: string, method: AttackMethod, force: UnitForce) =>
              runAction(() => {
                const current = syncRealTime(worldRef.current, Date.now());
                const res = attackEnterprise(current, current.activeProfileId, targetId, method, force);
                worldRef.current = res.world;
                setWorld(res.world);
                const newestAttack = res.world.attackHistory?.[0];
                completeJudgesStep(targetId === current.botThiefId ? "thief" : "raid");
                if (newestAttack && !judges) {
                  void postAttackRecord(
                    bindAttackIdsToWallet(newestAttack, current.activeProfileId, walletRef.current),
                    "sandbox",
                    res.world.now - Math.floor(Date.now() / 1000)
                  ).then((syncRes) => {
                    if (syncRes.mode === "live") setSyncStatus("live");
                  });
                }
                if (res.outcome.jackpotPayout > 0n) {
                  pushToast(
                    "gold",
                    "BOT THIEF JACKPOT!",
                    `Wiped defense to 0! Stole ${formatUsdc(res.outcome.cashStolen)} + ${formatUsdc(res.outcome.jackpotPayout)} bonus jackpot!`
                  );
                } else if (res.outcome.attackerWon) {
                  pushToast(
                    "success",
                    "Raid Victory",
                    `Stole ${formatUsdc(res.outcome.cashStolen)} USDC. Target stats revealed.`
                  );
                } else {
                  pushToast(
                    "danger",
                    "Raid Repelled",
                    `Defender held the line against your ATK ${res.outcome.attackPower}.`
                  );
                }
              })
            }
          />
        )}

        {activePage === "bounties" && (
          <BountiesPanel
            view={view}
            onClaimBounty={(reward: BountyReward) =>
              runAction(() => {
                setWorld((w) => claimBounty(w, w.activeProfileId, reward));
                pushToast(
                  "success",
                  "Bounty Claimed",
                  reward === "bonus_turns"
                    ? "+100 bonus turns queued for your next 10-minute cycle."
                    : reward === "attack_boost"
                    ? "+15% attack power for the next 5 minutes."
                    : "+15% defense power for the next 5 minutes."
                );
              })
            }
          />
        )}

        {activePage === "live" && (
          <LiveActivityPanel
            view={view}
            history={mergedAttackHistory}
            presence={presence}
            syncStatus={syncStatus}
          />
        )}

        {activePage === "guide" && <GuidePanel onNavigate={navigate} />}

        {isLegalPage(activePage) && <LegalPages page={activePage} onNavigate={navigate} />}
      </main>

      <footer className="site-footer" aria-label="Legal and Copyright">
        <div className="footer-links">
          <a className="game-home-link" href="/">Home</a>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className={`footer-link ${activePage === "terms" ? "active" : ""}`}
            onClick={() => navigate("terms")}
          >
            Terms of Service
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className={`footer-link ${activePage === "privacy" ? "active" : ""}`}
            onClick={() => navigate("privacy")}
          >
            Privacy Policy
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className={`footer-link ${activePage === "risk" ? "active" : ""}`}
            onClick={() => navigate("risk")}
          >
            Risk Disclosure
          </button>
          <span aria-hidden="true">·</span>
          <span>© 2026 {PROJECT_NAME}</span>
        </div>
      </footer>

      <MobileDock activePage={activePage} onSelect={navigate} />

      <ProfileModal
        open={profileModalOpen}
        profiles={playableProfiles}
        activeProfileId={world.activeProfileId}
        onClose={() => setProfileModalOpen(false)}
        onSwitch={(id) => {
          runAction(() => {
            setWorld((w) => switchProfile(w, id));
            pushToast("gold", "Profile Switched", `Now commanding ${world.enterprises[id]?.name}.`);
            setProfileModalOpen(false);
          });
        }}
        onCreate={(name, initialUsdc) => {
          runAction(() => {
            setWorld((w) => createProfile(w, name, initialUsdc));
            pushToast("success", "Profile Created", `${name} deployed with ${formatUsdc(initialUsdc)}.`);
            setProfileModalOpen(false);
          });
        }}
        onDelete={(id) => {
          runAction(() => {
            const victimName = world.enterprises[id]?.name ?? "Profile";
            setWorld((w) => deleteProfile(w, id));
            pushToast("gold", "Profile Removed", `${victimName} removed from local tracker.`);
          });
        }}
        onResetWorld={() => {
          if (judges) { resetJudges(); return; }
          setWorld(freshRealTimeWorld());
          pushToast("gold", "Sandbox Reset", "Fresh Round #1 world initialized.");
          setProfileModalOpen(false);
        }}
      />

      <DemoProofDrawer
        open={demoDrawerOpen}
        view={view}
        onClose={() => setDemoDrawerOpen(false)}
        onAdvanceTime={(secs) =>
          runAction(() => {
            setWorld((w) => advanceTime(w, secs));
            pushToast("gold", "Clock Advanced", `Fast-forwarded sandbox by ${secs / 60} min.`);
          })
        }
        onSettle={() =>
          runAction(() => {
            setWorld((w) => settleProfile(w, w.activeProfileId).world);
            pushToast("success", "Round Settled", "All locked funds unlocked for withdrawal.");
          })
        }
        onNewRound={() =>
          runAction(() => {
            const realMs = Date.now();
            setWorld((w) => syncRealTime(startNewRound(w), realMs));
            pushToast("gold", "New Round Started", "Fresh 72-hour round is live!");
          })
        }
        onResetWorld={() => {
          if (judges) { resetJudges(); return; }
          setWorld(freshRealTimeWorld());
          pushToast("gold", "Sandbox Reset", "Fresh Round #1 world initialized.");
        }}
        wallet={wallet}
        onOpenWallet={openWalletModal}
      />

      <WalletModal
        open={!judges && walletModalOpen}
        wallet={wallet}
        syndicateName={view.myEnterprise.name}
        freighterBusy={freighterBusy}
        freighterError={freighterError}
        onClose={() => setWalletModalOpen(false)}
        onConnectFreighter={() => {
          void handleConnectFreighter();
        }}
        onLinkPublicAddress={handleLinkPublicAddress}
        onDisconnect={handleDisconnectWallet}
      />
    </div>
  );
};
