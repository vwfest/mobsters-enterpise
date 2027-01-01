import { RaidAlerts } from "./components/RaidAlerts";
import { clearJudgesAlerts, collectLiveRaidAlerts, collectRaidAlerts, liveHistoryForPlayer } from "./engine/raidAlerts";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BountiesPanel } from "./components/BountiesPanel";
import { CrewPanel } from "./components/CrewPanel";
import { DemoProofDrawer } from "./components/DemoProofDrawer";
import { FloatingHud } from "./components/FloatingHud";
import { FinalShieldsBanner } from "./components/FinalShieldsBanner";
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
import { UsernameGate } from "./components/UsernameGate";
import { StarterPackClaim } from "./components/StarterPackClaim";
import { PlaySignIn } from "./components/PlaySignIn";
import { ActionBusyNote, useActionBusyGuard } from "./components/ActionBusyGuard";
import { additionalLockAmount, parseUsdcBalance } from "./engine/vaultActions";
import {
  forgetWalletProfile, hasPendingLink, hasSeenMerge, loadWalletProfile, markMergeSeen,
  mergePromptKey, rememberWalletProfile, setPendingLink, type WalletProfile,
} from "./engine/walletProfile";
import {
  CUSTODIAL_LABEL,
  METHOD_TO_CHAIN,
  REWARD_TO_CHAIN,
  UNIT_TO_CHAIN,
  custodialAction,
  fetchCustodialStatus,
  type AttackOutcome,
  type CustodialResult,
} from "./engine/custodialClient";
import { chainHireView, chainMaxHire } from "./engine/maxHire";
import {
  ATTACK_COOLDOWN_FALLBACK,
  cooldownErrorMessage,
  fetchCooldownData,
  isAttackCooldownError,
  parseCooldownData,
  type CooldownData,
} from "./engine/attackCooldown";
import { walletAction } from "./engine/walletAction";
import { applyLiveRivals, liveRivalTarget, parseLiveRivals, type LiveRival } from "./engine/liveRivals";
import { liveRevengeMap, parseLiveActivity, parseLiveFeed, parseLiveRevenges, type LiveActivityRow, type LiveFeedEntry, type LiveRevenge } from "./engine/liveFeed";
import { useChainHire } from "./engine/chainHireStore";
import { UNIT_SPECS } from "./engine/constants";
import {
  completeGoogleSignIn,
  continueGoogleOnly,
  fetchGoogleState,
  linkGoogleToWallet,
  mergeGoogleIntoWallet,
  signOutGoogle,
  startGoogleSignIn,
  GOOGLE_SIGNED_OUT,
  type GoogleState,
} from "./engine/googleAuth";
import { canDeposit, mergeCapSnapshot, type CapSnapshot } from "./engine/depositCap";
import { fetchDepositCap, loadLocalCap, recordDeposit, saveLocalCap, CAP_STORAGE_KEY } from "./engine/depositCapClient";
import {
  canSignMessages,
  fetchAccount,
  signInWithWallet,
  signOutWallet,
  SIGNED_OUT,
  type AccountState,
} from "./engine/account";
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
  accrueTurns,
  withdrawCash,
  computeRankTier,
  type GameWorld,
  type FogOfWarView,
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
  dedupePresenceEntries,
  loadPresence,
  parsePresence,
  PRESENCE_CHANNEL,
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_KEY,
  pruneCurrentPresence,
  prunePresence,
  recordHeartbeat,
  syncStoredPresence,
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
  aliasSelfOpaque,
  bindAttackIdsToOpaque,
  clearWalletSession,
  linkPublicAddress,
  loadWalletSession,
  saveWalletSession,
  sessionFromFreighter,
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
  const [account, setAccount] = useState<AccountState>(SIGNED_OUT);
  const accountRef = useRef(account);
  accountRef.current = account;
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const liveReady = account.authenticated && Boolean(account.username);
  const liveReadyRef = useRef(liveReady);
  const liveDisplayRef = useRef(false);
  const hireViewRef = useRef<FogOfWarView | null>(null);
  const [google, setGoogle] = useState<GoogleState>(GOOGLE_SIGNED_OUT);
  const [googleMsg, setGoogleMsg] = useState<string | null>(null);
  const [custodialLive, setCustodialLive] = useState(false);
  const [googleEnterprise, setGoogleEnterprise] = useState<boolean | null>(null);
  const [googleUsdc, setGoogleUsdc] = useState<string | null>(null);
  const [statusTick, setStatusTick] = useState(0);
  const refreshGoogleStatus = useCallback(() => setStatusTick((n) => n + 1), []);
  const [createBusy, setCreateBusy] = useState(false);
  const { guard: actionGuard, count: busyActions } = useActionBusyGuard(!judges);
  const actionQueue = useRef<Promise<void> | null>(null);
  const custodialQueue = !judges && google.signedIn && !account.authenticated;
  const actionIdentity = useRef("");
  actionIdentity.current = custodialQueue ? "google:" + (google.username ?? "") : "wallet:" + (account.username ?? "");
  const custodialLiveRef = useRef(false);
  const [rememberedWallet, setRememberedWallet] = useState<WalletProfile | null>(() => judges ? null : loadWalletProfile());
  const [profileLinkBusy, setProfileLinkBusy] = useState(false);
  const [profileLinkError, setProfileLinkError] = useState<string | null>(null);
  void profileLinkError;
  const [mergeReopened, setMergeReopened] = useState(false);
  const [mergeDismissedKey, setMergeDismissedKey] = useState<string | null>(null);
  const [pendingLink, setPendingLinkState] = useState(false);
  const linkingRef = useRef(false);
  const [walletIdentityLoaded, setWalletIdentityLoaded] = useState(false);
  const [googleLoaded, setGoogleLoaded] = useState(false);
  const browserHasWallet = wallet.connected || Boolean(rememberedWallet);
  custodialLiveRef.current = custodialLive && !wallet.connected && !google.linkedWallet && !browserHasWallet;
  const [capSnap, setCapSnap] = useState<CapSnapshot | null>(null);
  const capRef = useRef<CapSnapshot | null>(null);
  const applyCap = (incoming: CapSnapshot | null) => {
    if (!incoming) return;
    const merged = mergeCapSnapshot(capRef.current, incoming);
    capRef.current = merged;
    setCapSnap(merged);
  };
  liveReadyRef.current = liveReady;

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
      if (liveDisplayRef.current) return;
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
    const refreshLocal = (nowMs: number) => {
      const stored = syncStoredPresence(worldRef.current, nowMs);
      setPresenceBeats(stored);
    };
    const beat = () => {
      const nowMs = Date.now();
      setPresenceNowMs(nowMs);
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        refreshLocal(nowMs);
        return;
      }
      const beats = recordHeartbeat(worldRef.current.activeProfileId, nowMs, undefined, worldRef.current);
      setPresenceBeats(beats);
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
        const nowMs = Date.now();
        setPresenceBeats(pruneCurrentPresence(parsePresence(e.newValue ?? ""), worldRef.current, nowMs));
        setPresenceNowMs(nowMs);
      }
    };
    const onMessage = () => {
      const nowMs = Date.now();
      setPresenceBeats(pruneCurrentPresence(loadPresence(), worldRef.current, nowMs));
      setPresenceNowMs(nowMs);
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

  // Persist pruning immediately when a profile is deleted or the world changes profiles.
  const presenceProfileKey = world.enterpriseOrder.join("|");
  useEffect(() => {
    if (judges) return;
    setPresenceBeats(syncStoredPresence(worldRef.current, Date.now()));
  }, [presenceProfileKey, judges]);

  const googlePresenceReady = !judges && google.signedIn && Boolean(google.username);
  const googlePresenceRef = useRef(google);
  googlePresenceRef.current = google;

  // Cross-device Supabase live sync: heartbeat + poll presence & past attacks every 30s.
  useEffect(() => {
    if (judges) return;
    let cancelled = false;
    const syncRemote = async () => {
      const currentWorld = worldRef.current;
      const activeEnt = currentWorld.enterprises[currentWorld.activeProfileId];
      const networkMode = "sandbox" as const;

      const [hbRes, presRes, atkRes] = await Promise.all([
        activeEnt && (liveReadyRef.current || (googlePresenceRef.current.signedIn && googlePresenceRef.current.username))
          ? postPresenceHeartbeat({
              player_id: accountRef.current.playerId ?? googlePresenceRef.current.playerId ?? activeEnt.id,
              enterprise_name: accountRef.current.username ?? googlePresenceRef.current.username ?? activeEnt.name,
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
      // Always replace the previous snapshot, including when the new list is empty.
      setRemotePlayers(presRes.players);
      setPresenceNowMs(Date.now());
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
  }, [world.activeProfileId, wallet.connected, wallet.publicKey, judges, liveReady, googlePresenceReady, google.playerId]);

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
  const walletLive = !judges && liveReady && !google.signedIn;
  const chainHireEnabled = !judges && ((google.signedIn && !account.authenticated) || custodialLiveRef.current || walletLive);
  const chainHire = useChainHire(chainHireEnabled ? (walletLive ? "wallet:" + (account.username ?? "") : "google:" + (google.username ?? "")) : null, walletLive);
  const hireViewBase = useMemo(
    () => chainHire.enabled
      ? chainHireView(view, chainHire.state, (performance.now() - chainHire.receivedAt) / 1000)
      : view,
    [view, chainHire]
  );
  const [liveRivals, setLiveRivals] = useState<LiveRival[] | null>(null);
  const rivalsRevision = useRef(0);
  const [rivalsIdentity, setRivalsIdentity] = useState<string | null>(null);
  const currentRivalsIdentity = actionIdentity.current;

  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);
  const [feedTick, setFeedTick] = useState(0);
  const [liveActivity, setLiveActivity] = useState<LiveActivityRow[]>([]);
  const [liveRevenges, setLiveRevenges] = useState<LiveRevenge[]>([]);
  useEffect(() => {
    if (!chainHire.enabled) {
      setLiveRivals(null);
      return;
    }
    let cancelled = false;
    const identity = actionIdentity.current;
    const load = async () => {
      const revision = rivalsRevision.current;
      try {
        const r = await fetch("/api/auth?rivals=1", { credentials: "same-origin", cache: "no-store" });
        const d = r.ok ? await r.json() as { rivals?: unknown } : null;
        if (!cancelled && revision === rivalsRevision.current && identity === actionIdentity.current) {
          setLiveRivals(parseLiveRivals(d?.rivals));
          setRivalsIdentity(identity);
        }
      } catch {
        if (!cancelled && revision === rivalsRevision.current) setLiveRivals(null);
      }
    };
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") void load(); }, 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [chainHire.enabled, chainHire.state?.roundId, currentRivalsIdentity]);
  // Cooldown data is scoped to the signed-in account and round.
  const cooldownRound = chainHire.state?.roundId;
  const cooldownScope = JSON.stringify([currentRivalsIdentity, cooldownRound ?? null]);
  const cooldownScopeRef = useRef(cooldownScope);
  cooldownScopeRef.current = cooldownScope;
  const [cooldownState, setCooldownState] = useState<{ scope: string; data: CooldownData } | null>(null);
  const cooldownStateRef = useRef<{ scope: string; data: CooldownData } | null>(null);
  const cooldownSeq = useRef(0);
  const cooldownStoredSeq = useRef(0);
  const storeCooldowns = (scope: string, seq: number, data: CooldownData | null) => {
    if (scope !== cooldownScopeRef.current || seq < cooldownStoredSeq.current) return;
    cooldownStoredSeq.current = seq;
    const next = data && (data.roundId === null || cooldownRound === undefined || data.roundId === cooldownRound)
      ? { scope, data }
      : null;
    cooldownStateRef.current = next;
    setCooldownState(next);
  };
  const storeCooldownsRef = useRef(storeCooldowns);
  storeCooldownsRef.current = storeCooldowns;

  useEffect(() => {
    if (!chainHire.enabled) {
      setLiveFeed([]);
      setLiveRevenges([]);
      setLiveActivity([]);
      storeCooldownsRef.current(cooldownScopeRef.current, ++cooldownSeq.current, null);
      return;
    }
    let cancelled = false;
    const scope = cooldownScope;
    const load = async () => {
      const seq = ++cooldownSeq.current;
      try {
        const started = Date.now();
        const r = await fetch("/api/auth?feed=1", { credentials: "same-origin", cache: "no-store" });
        const d = r.ok ? await r.json() as { attacks?: unknown; revenges?: unknown; activity?: unknown } : null;
        if (!cancelled) {
          setLiveFeed(parseLiveFeed(d?.attacks));
          setLiveRevenges(parseLiveRevenges(d?.revenges));
          setLiveActivity(parseLiveActivity(d?.activity));
          const ended = Date.now();
          storeCooldownsRef.current(scope, seq, d ? parseCooldownData(d, started + Math.max(0, ended - started) / 2) : null);
        }
      } catch {
        if (!cancelled) {
          setLiveFeed([]);
          setLiveRevenges([]);
          setLiveActivity([]);
          storeCooldownsRef.current(scope, seq, null);
        }
      }
    };
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") void load(); }, 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [chainHire.enabled, feedTick, cooldownScope]);
  const hireView = useMemo(
    () => chainHire.enabled ? applyLiveRivals(hireViewBase, rivalsIdentity === currentRivalsIdentity ? liveRivals : null) : hireViewBase,
    [chainHire.enabled, hireViewBase, liveRivals, rivalsIdentity, currentRivalsIdentity]
  );
  const presence = useMemo(() => {
    const localView = buildPresenceView(world, prunePresence(presenceBeats, world), presenceNowMs, world.activeProfileId, {
      demoSimulation: judges,
    });
    if (judges) return localView;
    return mergeRemotePresenceIntoView(
      localView,
      aliasSelfOpaque(
        remotePlayers,
        world.activeProfileId,
        account.playerId ?? (google.signedIn ? google.playerId : null)
      ),
      presenceNowMs,
      world.activeProfileId
    );
  }, [world, presenceBeats, presenceNowMs, remotePlayers, account.playerId, judges, google.signedIn, google.playerId]);

  const mergedAttackHistory = useMemo(
    () => mergeAttackHistory(world.attackHistory ?? [], remoteAttacks),
    [world.attackHistory, remoteAttacks]
  );


  liveDisplayRef.current = chainHire.enabled;
  hireViewRef.current = hireView;
  // Live play shows only on-chain attacks against this player's own v2 enterprise. Until the
  // sign-in check finishes we cannot tell live play from the offline sandbox, so show nothing
  // rather than flash the local demo battle log.
  const identityPending = !judges && !(googleLoaded && (walletIdentityLoaded || !wallet.connected));
  // Any signed-in player is live on v2; never fall back to the local practice log for them.
  const livePlay = !judges && (chainHire.enabled || google.signedIn || account.authenticated);
  const liveName = livePlay ? (chainHire.state?.name || (google.signedIn ? google.username : null) || account.username || null) : null;
  const raidAlerts = useMemo(() => {
    if (judges) return collectRaidAlerts({ mode: "judges", world, remote: [], live: false });
    if (livePlay) return collectLiveRaidAlerts(liveFeed);
    if (identityPending) return [];
    return collectRaidAlerts({
      mode: "play",
      world,
      remote: remoteAttacks,
      live: syncStatus === "live",
      liveId: account.playerId ?? undefined,
    });
  }, [judges, livePlay, identityPending, liveFeed, world.activeProfileId, world.attackHistory, remoteAttacks, syncStatus, account.playerId]);
  const liveHistory = useMemo(() => liveHistoryForPlayer(liveFeed), [liveFeed]);
  // Live play: the local practice world (Crimson Cartel + simulated NPC rivals) must not leak
  // into the live UI. Show the live syndicate name, and drop simulated local presence rows.
  const displayHireView = useMemo(() => {
    if (!livePlay || !liveName || hireView.myEnterprise.name === liveName) return hireView;
    return { ...hireView, myEnterprise: { ...hireView.myEnterprise, name: liveName } };
  }, [livePlay, liveName, hireView]);
  const livePresence = useMemo(() => {
    if (identityPending) return { entries: [], onlineCount: 0, idleCount: 0 };
    if (!livePlay) return presence;
    const localIds = new Set(world.enterpriseOrder);
    const entries = presence.entries
      .filter((e) => e.isSelf || !localIds.has(e.id))
      .map((e) => (e.isSelf && liveName ? { ...e, name: liveName } : e));
    // Dedupe after renaming the viewer to its live syndicate name.
    return dedupePresenceEntries(entries);
  }, [livePlay, presence, world.enterpriseOrder, liveName, identityPending]);
  const presenceById = useMemo(() => {
    const map: Record<string, PresenceStatus> = {};
    for (const p of livePresence.entries) map[p.id] = p.status;
    return map;
  }, [livePresence]);

  const alertProfileName = livePlay ? (liveName ?? "Your syndicate") : view.myEnterprise.name;
  // Live revenge rights are the contract's own get_pending_revenges for this player (served by
  // /api/auth?feed=1 as opaque rival ids). They are never inferred from the attack feed, so a
  // revenge hit against you, a used revenge, an expired right or a previous round never shows one.
  const revengeExpiryByTarget = useMemo(() => {
    if (!livePlay) return view.revengeExpiryByTarget;
    if (!chainHire.enabled || !liveRivals || rivalsIdentity !== currentRivalsIdentity) return {};
    const ids = new Set(liveRivals.map((r) => r.id));
    return liveRevengeMap(liveRevenges, ids, hireView.now);
  }, [livePlay, view.revengeExpiryByTarget, chainHire.enabled, liveRevenges, liveRivals, rivalsIdentity, currentRivalsIdentity, hireView.now]);

  const playableProfiles = useMemo(
    () =>
      world.enterpriseOrder
        .map((id) => world.enterprises[id])
        .filter((e) => Boolean(e && e.isPlayable)),
    [world]
  );

  const liveCooldowns =
    livePlay && chainHire.enabled && cooldownState && cooldownState.scope === cooldownScope
      ? cooldownState.data
      : null;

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

  const runAction = (fn: () => void | Promise<void>, actionKey?: string) => {
    const live = !judges && (google.signedIn || account.authenticated || custodialLiveRef.current);
    const report = (err: unknown) => pushToast("danger", "Action Blocked", err instanceof Error ? err.message : "Operation failed.");
    if (!live) {
      try {
        const r = fn();
        if (r && typeof (r as Promise<void>).catch === "function") (r as Promise<void>).catch(report);
      } catch (err) {
        report(err);
      }
      return;
    }
    const key = actionGuard.currentKey(actionKey);
    if (key && actionGuard.has(key)) {
      pushToast("danger", "Still Sending", "That action is still being sent. Wait for its result before trying again.");
      return;
    }
    if (actionGuard.count() >= 20) {
      pushToast("danger", "Action Blocked", "Several actions are still being sent. Please wait a few seconds and try again.");
      return;
    }
    const token = key ?? "action:" + crypto.randomUUID();
    const identity = actionIdentity.current;
    const previous = actionQueue.current;
    try {
      // Stellar transactions from one account must use consecutive sequence numbers.
      // Other buttons remain usable; their custodial transactions wait in order.
      const r: void | Promise<void> = previous
        ? previous.then(() => {
            if (actionIdentity.current !== identity) throw new Error("Your signed-in account changed. Nothing was sent.");
            return fn();
          })
        : fn();
      if (r && typeof (r as Promise<void>).then === "function") {
        actionGuard.start(token);
        const done = (r as Promise<void>).catch(report).finally(() => {
          actionGuard.finish(token);
          if (actionQueue.current === done) actionQueue.current = null;
          if (google.signedIn) refreshGoogleStatus();
        });
        if (custodialQueue || custodialLiveRef.current || previous) actionQueue.current = done;
      }
    } catch (err) {
      actionGuard.finish(token);
      report(err);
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
      pushToast("success", "Wallet Connected", "Verify wallet ownership to choose your username.");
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
    pushToast("success", "Wallet Linked", "Public address linked for local viewing only.");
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

  useEffect(() => {
    if (judges) return;
    let cancelled = false;
    if (!wallet.connected) {
      setAccount(SIGNED_OUT);
      setWalletIdentityLoaded(true);
      return;
    }
    setWalletIdentityLoaded(false);
    void fetchAccount().then(async (st) => {
      if (cancelled) return;
      setAccount(st);
      if (!judges) {
        const g = await fetchGoogleState();
        if (!cancelled && g.signedIn) setGoogle(g);
      }
      if (!cancelled) setWalletIdentityLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [wallet.connected, wallet.publicKey, judges]);

  const handleSignIn = async () => {
    const w = walletRef.current;
    if (judges || !w.connected || !w.publicKey) return;
    setAuthBusy(true);
    setAuthError(null);
    const res = await signInWithWallet(w.publicKey);
    setAuthBusy(false);
    if (res.ok && res.state) {
      setAccount(res.state);
      // Wallet OR Google: signing in with the wallet ends any Google session.
      setGoogle((prev) => ({ ...GOOGLE_SIGNED_OUT, enabled: prev.enabled }));
      setPendingLink(false);
      setPendingLinkState(false);
    } else setAuthError(res.error ?? "Sign-in failed.");
  };

  const handleClaimed = (username: string, playerId: string | null) => {
    setAccount((prev) => ({ ...prev, configured: true, authenticated: true, username, playerId: playerId ?? prev.playerId }));
    if (google.signedIn) {
      setPendingLink(false);
      setPendingLinkState(false);
      void fetchGoogleState().then(setGoogle);
    }
    pushToast("success", "Username Claimed", "You are now known as " + username + ".");
  };

  const handleGateDisconnect = () => {
    void signOutWallet();
    setAccount(SIGNED_OUT);
    handleDisconnectWallet();
  };

  const duplicateGoogle = !judges && google.signedIn && Boolean(google.username) && !google.linkedWallet && browserHasWallet;
  const walletVerifiedHere =
    wallet.connected && account.authenticated &&
    (!google.walletPlayerId || !account.playerId || google.walletPlayerId === account.playerId);
  const currentMergeKey = duplicateGoogle && google.username
    ? mergePromptKey(google.username, google.walletUsername ?? account.username ?? rememberedWallet?.username ?? null)
    : "";
  const mergeSeen = Boolean(currentMergeKey && (mergeDismissedKey === currentMergeKey || hasSeenMerge(currentMergeKey)));

  useEffect(() => {
    if (judges || !wallet.connected || !wallet.publicKey) return;
    const previous = loadWalletProfile();
    const same = previous?.wallet.publicKey === wallet.publicKey;
    const preserve = same && previous?.profileId && (google.signedIn && !google.linkedWallet && Boolean(google.username) || hasPendingLink());
    const next: WalletProfile = {
      wallet,
      profileId: preserve ? previous!.profileId : world.activeProfileId,
      username: account.authenticated && account.username ? account.username : same ? previous?.username ?? null : null,
    };
    if (JSON.stringify(previous) !== JSON.stringify(next)) rememberWalletProfile(next);
    setRememberedWallet((prev) => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
  }, [judges, wallet, world.activeProfileId, account.authenticated, account.username, google.signedIn, google.linkedWallet, google.username]);

  const refreshLinkedIdentity = async () => {
    const [g, a] = await Promise.all([fetchGoogleState(), fetchAccount()]);
    setGoogle(g);
    setAccount(a);
    if (g.linkedWallet) {
      setPendingLink(false);
      setPendingLinkState(false);
      setCustodialLive(false);
      setMergeReopened(false);
      const saved = loadWalletProfile();
      if (saved?.profileId) {
        const id = saved.profileId;
        setWorld((w) => w.enterprises[id]?.isPlayable && w.activeProfileId !== id ? switchProfile(w, id) : w);
      }
    }
    return g;
  };

  const beginGoogleSignIn = () => {
    void startGoogleSignIn(worldRef.current.activeProfileId).then((r) => {
      if (!r.ok) setGoogleMsg(r.error ?? null);
    });
  };

  const runProfileLink = async (merge: boolean) => {
    if (judges || linkingRef.current) return;
    linkingRef.current = true;
    setProfileLinkBusy(true);
    setProfileLinkError(null);
    try {
      const r = merge && google.username
        ? await mergeGoogleIntoWallet(google.username, google.walletUsername ?? null)
        : await linkGoogleToWallet();
      if (!r.ok) {
        setProfileLinkError(r.error ?? "Could not link accounts.");
        setGoogleMsg(r.error ?? "Could not link accounts.");
      } else {
        setGoogleMsg(null);
        const saved = loadWalletProfile();
        if (!walletRef.current.connected && saved) {
          saveWalletSession(saved.wallet);
          setWallet(saved.wallet);
        }
        pushToast("success", merge ? "Profiles Merged" : "Google Linked", "You are playing as " + (r.username ?? "your wallet profile") + ".");
      }
      await refreshLinkedIdentity();
    } finally {
      linkingRef.current = false;
      setProfileLinkBusy(false);
    }
  };

  const verifyExistingWallet = async () => {
    if (judges) return;
    setProfileLinkBusy(true);
    setProfileLinkError(null);
    try {
      // Always ask Freighter which account is current, then verify that account with a signature.
      const result = await connectFreighter();
      const session = sessionFromFreighter(result);
      if (!session?.publicKey) {
        setProfileLinkError(result.error ?? "Freighter did not return a wallet.");
        return;
      }
      const res = await signInWithWallet(session.publicKey);
      if (!res.ok || !res.state) {
        setProfileLinkError(res.error ?? "Wallet verification failed.");
        return;
      }
      saveWalletSession(session);
      setWallet(session);
      walletRef.current = session;
      setAccount(res.state);
      await fetchGoogleState().then(setGoogle);
    } finally {
      setProfileLinkBusy(false);
    }
  };

  const useGoogleOnly = async () => {
    if (judges || profileLinkBusy) return;
    setProfileLinkBusy(true);
    setProfileLinkError(null);
    try {
      // Both the local wallet record and the server wallet session must be cleared.
      const out = await fetch("/api/auth", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      });
      if (!out.ok) {
        setProfileLinkError("Could not disconnect the wallet. Please try again.");
        return;
      }
      const r = await continueGoogleOnly();
      if (!r.ok) {
        setProfileLinkError(r.error ?? "Could not continue with Google.");
        return;
      }
      forgetWalletProfile();
      clearWalletSession();
      setWallet(DISCONNECTED_WALLET);
      setRememberedWallet(null);
      setAccount(SIGNED_OUT);
      setPendingLinkState(false);
      setGoogle(await fetchGoogleState());
    } catch {
      setProfileLinkError("Network error. Please try again.");
    } finally {
      setProfileLinkBusy(false);
    }
  };

  // Finish a link that was deferred because the wallet session had expired.
  // Existing duplicate profiles are never merged without the player's confirmation.
  useEffect(() => {
    if (judges || !pendingLink || !google.signedIn) return;
    if (google.linkedWallet) {
      if (!google.conflict) {
        setPendingLink(false);
        setPendingLinkState(false);
      }
      return;
    }
    if (!walletVerifiedHere || google.conflict) return;
    if (google.username || !account.username) return;
    void runProfileLink(false);
    // The pending flag is cleared by a successful link; failures remain visible for retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [judges, pendingLink, google.signedIn, google.linkedWallet, google.username, google.conflict, walletVerifiedHere, account.username]);

  void verifyExistingWallet;
  void useGoogleOnly;
  const dismissMerge = () => {
    if (currentMergeKey) {
      markMergeSeen(currentMergeKey);
      setMergeDismissedKey(currentMergeKey);
    }
    setMergeReopened(false);
  };

  const signGoogleOut = () => {
    setPendingLink(false);
    setPendingLinkState(false);
    setCustodialLive(false);
    setProfileLinkError(null);
    void signOutGoogle().then(() => setGoogle((prev) => ({ ...GOOGLE_SIGNED_OUT, enabled: prev.enabled })));
  };

  void dismissMerge;
  let profileLinkMode: "merge" | "verify" | "retry" | null = null;
  if (!judges && google.signedIn) {
    if (duplicateGoogle && !google.conflict) {
      if (mergeReopened || !mergeSeen) {
        profileLinkMode = walletVerifiedHere && google.canMerge ? "merge" : "verify";
      }
    } else if (!google.linkedWallet && browserHasWallet && !google.username) {
      if (!walletVerifiedHere) profileLinkMode = "verify";
      else if (account.username) profileLinkMode = "retry";
    }
  }
  // Avoid flashing the verification prompt while the initial wallet session is loading.
  const showProfileLink = profileLinkMode !== null && (walletIdentityLoaded || !wallet.connected || google.linkedWallet);

  // Website-only $1,000 per-round deposit cap: refresh from the server (contract events
  // preferred) and follow updates from other tabs.
  const googleCap = !judges && google.signedIn && !account.authenticated;
  const googleCapRef = useRef(googleCap);
  googleCapRef.current = googleCap;
  const capIdentity = googleCap
    ? "google:" + (google.username ?? "")
    : liveReady ? "wallet:" + (account.username ?? "") : "local";
  const previousCapIdentity = useRef(capIdentity);

  useEffect(() => {
    if (judges) return;
    let cancelled = false;
    if (previousCapIdentity.current !== capIdentity) {
      previousCapIdentity.current = capIdentity;
      capRef.current = null;
      setCapSnap(null);
    }
    const serverCap = googleCap || liveReady;
    const refresh = async () => {
      const localRound = worldRef.current.roundId;
      if (serverCap) {
        const remote = await fetchDepositCap(googleCap);
        if (!cancelled && remote) {
          applyCap(remote);
          return;
        }
        // Google accounts must not inherit deposits from a local browser save.
        if (googleCap) return;
      }
      if (!cancelled) {
        const local = loadLocalCap(localRound);
        if (capRef.current && capRef.current.roundId !== localRound) capRef.current = null;
        applyCap(local);
      }
    };
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh();
    }, 30_000);
    const onStorage = (e: StorageEvent) => {
      if (e.key === CAP_STORAGE_KEY && !serverCap) applyCap(loadLocalCap(worldRef.current.roundId));
    };
    const onFocus = () => void refresh();
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, [judges, liveReady, world.roundId, googleCap, capIdentity, statusTick]);

  const handleDepositRecorded = (amount: bigint) => {
    if (judges) return;
    const roundId = worldRef.current.roundId;
    const base = capRef.current && (liveReadyRef.current || googleCapRef.current || capRef.current.roundId === roundId)
      ? capRef.current
      : { roundId, deposited: 0n, version: 0 };
    const next = { roundId: base.roundId, deposited: base.deposited + amount, version: base.version + 1 };
    capRef.current = next;
    setCapSnap(next);
    if (googleCapRef.current) {
      // The custodial server already recorded this deposit. Only read the resulting total.
      void fetchDepositCap(true).then((r) => { if (googleCapRef.current) applyCap(r); });
    } else if (liveReadyRef.current) {
      void recordDeposit(amount).then((r) => applyCap(r));
    } else {
      saveLocalCap(next);
    }
  };

  useEffect(() => {
    if (judges) return;
    let cancelled = false;
    void (async () => {
      const done = await completeGoogleSignIn();
      if (cancelled) return;
      if (done && (!done.ok || done.error)) setGoogleMsg(done.error ?? "Google sign-in failed.");
      const st = await fetchGoogleState();
      if (!cancelled) {
        setGoogle(st);
        setGoogleLoaded(true);
        setPendingLinkState(false);
        if (st.signedIn) {
          // Google sign-in replaces any wallet session in this browser.
          clearWalletSession();
          setWallet(DISCONNECTED_WALLET);
          walletRef.current = DISCONNECTED_WALLET;
          setAccount(SIGNED_OUT);
        }
        if (done?.ok && st.linkedWallet) {
          setPendingLink(false);
          setPendingLinkState(false);
          setCustodialLive(false);
          void fetchAccount().then(setAccount);
          const saved = loadWalletProfile();
          if (saved?.profileId) {
            const id = saved.profileId;
            setWorld((w) => w.enterprises[id]?.isPlayable && w.activeProfileId !== id ? switchProfile(w, id) : w);
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [judges]);

  useEffect(() => {
    if (judges || !google.signedIn) {
      setGoogleEnterprise(null);
      return;
    }
    let cancelled = false;
    void fetchCustodialStatus().then((st) => {
      if (!cancelled) {
        setGoogleEnterprise(st.hasEnterprise);
        setGoogleUsdc(st.usdcBalance);
        if (st.available && st.funded) setCustodialLive(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [judges, google.signedIn, google.username, statusTick]);

  const googleMode = !judges && google.signedIn && !account.authenticated;
  const googleNeedsSyndicate = googleMode && googleEnterprise !== true;
  const googleUsdcStroops = parseUsdcBalance(googleUsdc);
  const googleCanCreate = googleEnterprise === false && googleUsdcStroops !== null && googleUsdcStroops >= 1_000_000_000n;

  const createGoogleSyndicate = async () => {
    if (createBusy) return;
    setCreateBusy(true);
    try {
      const raw = (google.username ?? "Syndicate").replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 32);
      const r = await sendCustodialAction("create_enterprise", { name: raw.length >= 3 ? raw : "Syndicate", initial_deposit: "1000000000" });
      if (!r.ok) {
        pushToast("danger", "Could Not Create Syndicate", r.error ?? "Please try again.");
        return;
      }
      setGoogleEnterprise(true);
      refreshGoogleStatus();
      pushToast("success", "Syndicate Created", "Your syndicate is live on Testnet.");
    } finally {
      setCreateBusy(false);
    }
  };

  const handleGoogleClaimed = (username: string) => {
    setGoogle((prev) => ({ ...prev, signedIn: true, username }));
    pushToast("success", "Username Claimed", "You are now known as " + username + ".");
  };

  const sendCustodialAction = async (action: string, params: Record<string, unknown>) => {
    const epoch = chainHire.beginAction();
    try {
      const result = await custodialAction(action, params);
      if (result.ok && action === "hire_units" && typeof params.amount === "number") {
        const unit = (Object.keys(UNIT_TO_CHAIN) as UnitType[]).find((u) => UNIT_TO_CHAIN[u] === params.unit_type);
        if (unit) chainHire.recordHire(epoch, unit, params.amount);
      }
      return result;
    } finally {
      // Update availability in the background so the result and next action are not delayed.
      void chainHire.refresh(epoch);
    }
  };

  /** Replaces a rejected raid's cooldown error with the exact time the player can raid that rival again. */
  const pushCooldownError = async (error: string | undefined, targetId: unknown): Promise<boolean> => {
    if (!isAttackCooldownError(error)) return false;
    const scope = cooldownScopeRef.current;
    let message = error ?? ATTACK_COOLDOWN_FALLBACK;
    try {
      if (typeof targetId === "string" && targetId && liveDisplayRef.current) {
        const seq = ++cooldownSeq.current;
        const fresh = await fetchCooldownData();
        if (scope !== cooldownScopeRef.current) return true;
        const cached = cooldownStateRef.current?.scope === scope ? cooldownStateRef.current.data : null;
        if (fresh) storeCooldownsRef.current(scope, seq, fresh);
        const data = fresh ?? cached;
        const usable = data && (data.roundId === null || cooldownRound === undefined ||
          data.roundId === cooldownScopeRound()) ? data : null;
        const name = hireViewRef.current?.directory.find((d) => d.publicInfo.id === targetId)?.publicInfo.name ?? "this rival";
        message = cooldownErrorMessage(name, targetId, usable, Date.now());
      }
    } catch {
      message = error ?? ATTACK_COOLDOWN_FALLBACK;
    }
    pushToast("danger", "Testnet Action Failed", message);
    return true;
  };
  const cooldownScopeRound = (): number | null => {
    try {
      const parsed = JSON.parse(cooldownScopeRef.current) as unknown;
      return Array.isArray(parsed) && typeof parsed[1] === "number" ? parsed[1] : null;
    } catch {
      return null;
    }
  };

  /** Runs a custodial Testnet action first when Google-only live mode is on. Returns the server result. */
  const custodialGateResult = async (action: string, params: Record<string, unknown>): Promise<CustodialResult> => {
    if (judges) return { ok: true };
    if (google.signedIn && !account.authenticated) {
      if (googleEnterprise === false) {
        pushToast("danger", "No Syndicate Yet", "No enterprise on this contract yet. Create your syndicate (needs Test USDC: claim the starter pack first).");
        return { ok: false };
      }
      const gr = await sendCustodialAction(action, params);
      if (!gr.ok) {
        if (action !== "attack" || !(await pushCooldownError(gr.error, params.defender_id)))
          pushToast("danger", "Testnet Action Failed", gr.error ?? "Please try again.");
        if (/No enterprise on this contract/.test(gr.error ?? "")) setGoogleEnterprise(false);
        return gr;
      }
      return gr;
    }
    if (!custodialLiveRef.current) return { ok: true };
    const r = await sendCustodialAction(action, params);
    if (!r.ok) {
      if (action !== "attack" || !(await pushCooldownError(r.error, params.defender_id)))
        pushToast("danger", "Testnet Action Failed", r.error ?? "Please try again.");
      return r;
    }
    return r;
  };

  const custodialGate = async (action: string, params: Record<string, unknown>): Promise<boolean> =>
    (await custodialGateResult(action, params)).ok;

  /** Always tells the attacker what the confirmed on-chain raid did. */
  const showRaidOutcome = (attack: AttackOutcome | undefined) => {
    if (!attack) {
      pushToast("success", "Raid confirmed", "Testnet confirmed your raid. The outcome is listed in Past Attacks.");
      return;
    }
    const lost = attack.attackerLosses.hitmen + attack.attackerLosses.thugs + attack.attackerLosses.bodyguards;
    const revenge = attack.revengeUsed ? " Revenge used." : "";
    if (attack.attackerWon) {
      const jackpot = attack.jackpotPayout > 0n ? " + " + formatUsdc(attack.jackpotPayout) + " jackpot" : "";
      pushToast("success", "Raid Victory", "You stole " + formatUsdc(attack.cashStolen) + " test USDC" + jackpot + ". Your crew lost " + lost + " units." + revenge);
    } else {
      pushToast("danger", "Raid Repelled", "The defender held. Nothing was stolen and your crew lost " + lost + " units." + revenge);
    }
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

  const signedInToPlay = account.authenticated || google.signedIn;
  const identityChecked = googleLoaded && (walletIdentityLoaded || !wallet.connected);
  if (!judges && !signedInToPlay) {
    return (
      <PlaySignIn
        freighterBusy={freighterBusy}
        freighterError={freighterError}
        walletConnected={wallet.connected}
        authBusy={authBusy}
        authError={identityChecked ? authError : null}
        googleEnabled={google.enabled}
        googleMessage={googleMsg}
        onConnectFreighter={() => { void handleConnectFreighter(); }}
        onVerifyWallet={() => { void handleSignIn(); }}
        onGoogleSignIn={beginGoogleSignIn}
      />
    );
  }

  return (
    <div className={judges ? "app-shell judges-mode" : "app-shell"}>
      {!judges && <ActionBusyNote count={busyActions} />}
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
        view={chainHire.enabled ? displayHireView : view}
        turnsView={chainHire.enabled ? displayHireView : undefined}
        cashView={chainHire.enabled ? displayHireView : undefined}
        chainPending={chainHire.enabled && !chainHire.state}
        profileCount={playableProfiles.length}
        onOpenProfiles={() => setProfileModalOpen(true)}
        onOpenDemoDrawer={() => setDemoDrawerOpen(true)}
        onGoHome={() => navigate("hq")}
        onlineCount={livePresence.onlineCount}
        onOpenLive={() => navigate("live")}
        wallet={wallet}
        onOpenWallet={openWalletModal}
        signedInAs={judges ? null : google.signedIn ? "google" : account.authenticated ? "wallet" : null}
        hideLocalStats={googleNeedsSyndicate}
        onSignOut={judges ? undefined : () => {
          if (google.signedIn) signGoogleOut();
          else handleGateDisconnect();
        }}
        alerts={
          <RaidAlerts
            key={(judges ? "judges" : "play") + ":" + world.activeProfileId + ":" + (judges ? targetsVersion : 0)}
            mode={judges ? "judges" : "play"}
            profileId={world.activeProfileId}
            profileName={alertProfileName}
            alerts={raidAlerts}
            now={livePlay ? (Date.now() + (liveCooldowns?.offsetMs ?? 0)) / 1000 : view.now}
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

      <FinalShieldsBanner view={chainHire.enabled ? displayHireView : view} />

      <FloatingToasts toasts={toasts} onDismiss={dismissToast} />

      {!termsAccepted && (
        <TermsBanner onAccept={handleAcceptTerms} onNavigate={navigate} />
      )}

      {!judges && google.signedIn && Boolean(google.username) && (
        <StarterPackClaim enabled={!judges && google.signedIn && Boolean(google.username)} onChanged={refreshGoogleStatus} />
      )}



      {!judges && google.signedIn && google.username && !google.linkedWallet && !browserHasWallet && (
        <div className="google-sandbox-note" role="status" data-testid="google-sandbox-note">
          <>
            <strong data-testid="custodial-label">{CUSTODIAL_LABEL}</strong>{" "}
            Playing live on Testnet as {google.username} with a Testnet account held by the game.
          </>
        </div>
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
        {googleNeedsSyndicate && (
          <section className="play-signin-card" data-testid="create-syndicate" role="status">
            <h2>Create your syndicate</h2>
            <p className="card-sub">No enterprise on this contract yet. Creating one needs Test USDC: claim the starter pack first.</p>
            <button type="button" className="btn btn-gold" disabled={createBusy || !googleCanCreate} onClick={() => { void createGoogleSyndicate(); }} data-testid="create-syndicate-btn">
              {createBusy ? "Creating…" : "Create your syndicate (100 Test USDC)"}
            </button>
            {!googleCanCreate && <p className="card-sub" data-testid="claim-first">Claim starter pack first.</p>}
          </section>
        )}
        {!googleNeedsSyndicate && (<>
        {activePage === "hq" && (
          <HqPanel
            view={chainHire.enabled ? displayHireView : view}
            chainPending={chainHire.enabled && !chainHire.state}
            liveActivity={livePlay ? liveActivity : null}
            nextMoveDismissed={nextMoveDismissed}
            onDismissNextMove={handleDismissNextMove}
            onNavigate={navigate}
            wallet={wallet}
            onOpenWallet={openWalletModal}
            hideWalletChip={!judges && google.signedIn}
            depositCap={judges ? undefined : { deposited: capSnap?.deposited ?? 0n, roundId: capSnap?.roundId ?? world.roundId }}
            custodialWalletBalance={googleMode ? googleUsdcStroops : undefined}
            onDeposit={(amt) =>
              runAction(async () => {
                if (googleMode && googleUsdcStroops !== null && amt > googleUsdcStroops) {
                  pushToast("danger", "Not Enough Test USDC", "Your Testnet account wallet has " + formatUsdc(googleUsdcStroops) + ". Deposit a smaller amount or add Test USDC to the wallet.");
                  return;
                }
                if (!judges && !canDeposit(capRef.current?.deposited ?? 0n, amt)) {
                  throw new Error("Round limit reached ($1,000). Deposits reset when a new round starts.");
                }
                if (!(await custodialGate("deposit_cash", { amount: amt.toString() }))) return;
                setWorld((w) => depositCash(w, w.activeProfileId, amt));
                if (!judges) handleDepositRecorded(amt);
                pushToast("success", "Deposit Complete", `Added ${formatUsdc(amt)} to your vault.`);
              }, "deposit")
            }
            onWithdraw={(amt) =>
              runAction(async () => {
                if (!(await custodialGate("withdraw_cash", { amount: amt.toString() }))) return;
                setWorld((w) => withdrawCash(w, w.activeProfileId, amt));
                pushToast("success", "Withdrawal Complete", `Withdrew ${formatUsdc(amt)} unlocked USDC.`);
              }, "withdraw")
            }
            onLock={(amt) =>
              runAction(async () => {
                if (googleMode) {
                  // The contract adds to locked cash, while Lock 50% chooses a total target.
                  const mine = worldRef.current.enterprises[worldRef.current.activeProfileId];
                  const additional = mine ? additionalLockAmount(mine.cash, mine.lockedCash) : 0n;
                  if (!mine || additional <= 0n) {
                    pushToast("gold", "Vault Already Locked", "At least half of this vault is already locked until the round ends.");
                    return;
                  }
                  if (!(await custodialGate("lock_cash", { amount: additional.toString() }))) return;
                  setWorld((w) => lockCash(w, w.activeProfileId, mine.lockedCash + additional));
                  pushToast("gold", "Vault Updated", "Locked " + formatUsdc(additional) + " more until the round ends.");
                  return;
                }
                if (!(await custodialGate("lock_cash", { amount: amt.toString() }))) return;
                setWorld((w) => lockCash(w, w.activeProfileId, amt));
                pushToast("gold", "Vault Updated", `Locked balance set to ${formatUsdc(amt)}.`);
              }, "lock")
            }
          />
        )}

        {activePage === "crew" && (
          <CrewPanel
            view={chainHire.enabled ? displayHireView : hireView}
            live={chainHire.enabled ? { state: chainHire.state } : undefined}
            onHire={(unit: UnitType, qty: number, isMax = false) =>
              runAction(async () => {
                let amount = qty;
                if (chainHire.enabled && isMax) {
                  const identity = actionIdentity.current;
                  const fresh = await chainHire.checkForMax();
                  if (actionIdentity.current !== identity) throw new Error("Your signed-in account changed. Nothing was sent.");
                  if (!fresh) throw new Error("Could not read Testnet turns. Nothing was sent. Please try again.");
                  amount = Math.min(qty, chainMaxHire(fresh, unit));
                  if (amount <= 0) {
                    void chainHire.refresh();
                    throw new Error("No units can be hired with your current Testnet turns and unlocked USDC.");
                  }
                }
                if (!(await custodialGate("hire_units", { unit_type: UNIT_TO_CHAIN[unit], amount }))) return;
                if (judges) {
                  const hired = hireUnits(syncRealTime(worldRef.current, Date.now()), worldRef.current.activeProfileId, unit, amount);
                  worldRef.current = hired;
                  setWorld(hired);
                  completeJudgesStep("hire");
                } else if (chainHire.enabled) {
                  // The chain transaction already succeeded. Keep the browser mirror solvent
                  // even when its older local resources are lower than the on-chain resources.
                  setWorld((w) => {
                    if (w.now >= w.roundEnd) return w;
                    const e = w.enterprises[w.activeProfileId];
                    if (!e || !e.isPlayable || e.settled) return w;
                    const local = { ...e };
                    accrueTurns(local, w.now, w.roundEnd);
                    const localTurns = local.turns;
                    const byTurns = Math.floor(localTurns / UNIT_SPECS[unit].turnCost);
                    const byCash = w.hireUsdcCost > 0n ? Number(e.cash / w.hireUsdcCost) : 0;
                    const mirrored = Math.min(amount, byTurns, byCash);
                    return mirrored > 0 ? hireUnits(w, w.activeProfileId, unit, mirrored) : w;
                  });
                } else {
                  setWorld((w) => hireUnits(w, w.activeProfileId, unit, amount));
                }
                pushToast("success", "Crew Recruited", `Hired ${amount} ${unit}(s).`);
              }, "hire:" + unit)
            }
          />
        )}

        {activePage === "rivals" && (
          <TargetsPanel
            key={judges ? targetsVersion : undefined}
            view={chainHire.enabled ? displayHireView : view}
            presenceById={presenceById}
            revengeExpiryByTarget={revengeExpiryByTarget}
            cooldownData={liveCooldowns}
            onScout={(targetId: string, fee: bigint) =>
              runAction(async () => {
                const current = syncRealTime(worldRef.current, Date.now());
                const liveScout = liveDisplayRef.current;
                const scoutTarget = liveScout ? liveRivalTarget(hireViewRef.current, targetId) : null;
                if (liveScout && !scoutTarget) {
                  pushToast("danger", "Rival unavailable", "Refresh the Rivals list and choose again.");
                  return;
                }
                if (liveScout && liveReadyRef.current && scoutTarget) {
                  const address = wallet.publicKey;
                  if (!address || wallet.mode !== "freighter") {
                    pushToast("danger", "Freighter Required", "Connect and verify Freighter to scout on Testnet.");
                    return;
                  }
                  const identity = actionIdentity.current;
                  const epoch = chainHire.beginAction();
                  let result;
                  try {
                    result = await walletAction("scout_enterprise", { target_id: scoutTarget, fee_usdc: fee.toString() }, address);
                  } finally {
                    void chainHire.refresh(epoch);
                  }
                  if (!result.ok) {
                    pushToast("danger", "Testnet Action Failed", result.error ?? "Please try again.");
                    return;
                  }
                  let latest: LiveRival[] | null = null;
                  for (let attempt = 0; attempt < (result.pending ? 3 : 1); attempt++) {
                    if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, 1500));
                    try {
                      const r = await fetch("/api/auth?rivals=1", { credentials: "same-origin", cache: "no-store" });
                      const d = r.ok ? await r.json() as { rivals?: unknown } : null;
                      latest = parseLiveRivals(d?.rivals);
                    } catch {
                      latest = null;
                    }
                    if (latest?.find((r) => r.id === scoutTarget)?.intel) break;
                  }
                  if (identity !== actionIdentity.current) return;
                  rivalsRevision.current++;
                  if (latest) {
                    setLiveRivals(latest);
                    setRivalsIdentity(identity);
                  }
                  const intel = latest?.find((r) => r.id === scoutTarget)?.intel;
                  if (result.scout?.success === false) {
                    pushToast("danger", "Scout Caught!", "Full fee (" + formatUsdc(fee) + ") transferred to target. No new intel revealed.");
                  } else if (result.scout?.success && result.scout.defensePower !== undefined && result.scout.cash !== undefined) {
                    pushToast("success", "Scout Succeeded!", "Intel revealed: DEF " + result.scout.defensePower + " · Vault " + formatUsdc(BigInt(result.scout.cash)) + ".");
                  } else if (intel && !result.pending && !result.scout) {
                    pushToast("success", "Scout completed", "Latest intel: DEF " + intel.defensePower + " · Vault " + formatUsdc(BigInt(intel.cash)) + ".");
                  } else {
                    pushToast("gold", "Scout submitted", "Intel is not available yet. The Rivals list will refresh automatically.");
                  }
                  return;
                }
                if (liveScout && scoutTarget && !judges && ((google.signedIn && !account.authenticated) || custodialLiveRef.current)) {
                  if (google.signedIn && googleEnterprise === false) {
                    pushToast("danger", "No Syndicate Yet", "No enterprise on this contract yet. Create your syndicate (needs Test USDC: claim the starter pack first).");
                    return;
                  }
                  const identity = actionIdentity.current;
                  const result = await sendCustodialAction("scout_enterprise", { target_id: scoutTarget, fee_usdc: fee.toString() });
                  if (!result.ok) {
                    pushToast("danger", "Testnet Action Failed", result.error ?? "Please try again.");
                    if (/No enterprise on this contract/.test(result.error ?? "")) setGoogleEnterprise(false);
                    return;
                  }
                  let latest: LiveRival[] | null = null;
                  for (let attempt = 0; attempt < (result.pending ? 3 : 1); attempt++) {
                    if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, 1500));
                    try {
                      const r = await fetch("/api/auth?rivals=1", { credentials: "same-origin", cache: "no-store" });
                      const d = r.ok ? await r.json() as { rivals?: unknown } : null;
                      latest = parseLiveRivals(d?.rivals);
                    } catch {
                      latest = null;
                    }
                    if (latest?.find((r) => r.id === scoutTarget)?.intel) break;
                  }
                  if (identity !== actionIdentity.current) return;
                  rivalsRevision.current++;
                  if (latest) {
                    setLiveRivals(latest);
                    setRivalsIdentity(identity);
                  }
                  const intel = latest?.find((r) => r.id === scoutTarget)?.intel;
                  if (result.scout?.success === false) {
                    pushToast("danger", "Scout Caught!", "Full fee (" + formatUsdc(fee) + ") transferred to target. No new intel revealed.");
                  } else if (result.scout?.success && result.scout.defensePower !== undefined && result.scout.cash !== undefined) {
                    pushToast("success", "Scout Succeeded!", "Intel revealed: DEF " + result.scout.defensePower + " · Vault " + formatUsdc(BigInt(result.scout.cash)) + ".");
                  } else if (intel && !result.pending && !result.scout) {
                    pushToast("success", "Scout completed", "Latest intel: DEF " + intel.defensePower + " · Vault " + formatUsdc(BigInt(intel.cash)) + ".");
                  } else {
                    pushToast("gold", "Scout submitted", "Intel is not available yet. The Rivals list will refresh automatically.");
                  }
                  return;
                }
                if (!(await custodialGate("scout_enterprise", { target_id: scoutTarget ?? "", fee_usdc: fee.toString() }))) return;
                if (liveScout) {
                  pushToast("success", "Scout submitted", "Refreshing your on-chain syndicate.");
                  void chainHire.refresh();
                  return;
                }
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
              }, "scout:" + targetId)
            }
            onAttack={(targetId: string, method: AttackMethod, force: UnitForce) =>
              runAction(async () => {
                const current = syncRealTime(worldRef.current, Date.now());
                const attackTarget = liveDisplayRef.current ? liveRivalTarget(hireViewRef.current, targetId) : null;
                if (liveDisplayRef.current && liveReadyRef.current) {
                  if (!attackTarget) {
                    pushToast("danger", "Rival unavailable", "Refresh the Rivals list and choose again.");
                    return;
                  }
                  const address = wallet.publicKey;
                  if (!address || wallet.mode !== "freighter") {
                    pushToast("danger", "Freighter Required", "Connect and verify Freighter to raid on Testnet.");
                    return;
                  }
                  const epoch = chainHire.beginAction();
                  let result;
                  try {
                    result = await walletAction("attack", {
                      defender_id: attackTarget,
                      method: METHOD_TO_CHAIN[method],
                      sent_units: { hitmen: force.hitmen, thugs: force.thugs, bodyguards: force.bodyguards },
                    }, address);
                  } finally {
                    void chainHire.refresh(epoch);
                  }
                  if (!result.ok) {
                    if (!(await pushCooldownError(result.error, attackTarget)))
                      pushToast("danger", "Testnet Action Failed", result.error ?? "Please try again.");
                    return;
                  }
                  if (result.pending) pushToast("gold", "Raid submitted", "Testnet has not confirmed it yet. The outcome will appear in Past Attacks.");
                  else showRaidOutcome(result.attack);
                  setFeedTick((t) => t + 1);
                  return;
                }
                if (liveDisplayRef.current && !attackTarget) {
                  pushToast("danger", "Rival unavailable", "Refresh the Rivals list and choose again.");
                  return;
                }
                const gr = await custodialGateResult("attack", {
                    defender_id: attackTarget ?? "",
                    method: METHOD_TO_CHAIN[method],
                    sent_units: { hitmen: force.hitmen, thugs: force.thugs, bodyguards: force.bodyguards },
                  });
                if (!gr.ok) return;
                if (liveDisplayRef.current && liveReadyRef.current) return; // Freighter raids are handled above; never run the practice engine.
                if (liveDisplayRef.current && !liveReadyRef.current) {
                  if (gr.pending) pushToast("gold", "Raid submitted", "Testnet has not confirmed it yet. The outcome will appear in Past Attacks.");
                  else showRaidOutcome(gr.attack);
                  setFeedTick((t) => t + 1);
                  void chainHire.refresh();
                  return;
                }
                const res = attackEnterprise(current, current.activeProfileId, targetId, method, force);
                worldRef.current = res.world;
                setWorld(res.world);
                const newestAttack = res.world.attackHistory?.[0];
                completeJudgesStep(targetId === current.botThiefId ? "thief" : "raid");
                if (newestAttack && !judges) {
                  if (liveReadyRef.current) {
                    void postAttackRecord(
                      bindAttackIdsToOpaque(newestAttack, current.activeProfileId, accountRef.current.playerId),
                      "sandbox",
                      res.world.now - Math.floor(Date.now() / 1000)
                    ).then((syncRes) => {
                      if (syncRes.mode === "live") setSyncStatus("live");
                    });
                  }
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
              }, "attack:" + targetId)
            }
          />
        )}

        {activePage === "bounties" && (
          <BountiesPanel
            view={chainHire.enabled ? displayHireView : view}
            onClaimBounty={(reward: BountyReward) =>
              runAction(async () => {
                if (!(await custodialGate("claim_bounty", { reward: REWARD_TO_CHAIN[reward] }))) return;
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
              }, "bounty:" + reward)
            }
          />
        )}

        {activePage === "live" && (
          <LiveActivityPanel
            view={chainHire.enabled ? displayHireView : view}
            history={chainHire.enabled ? liveHistory : mergedAttackHistory}
            relativeNow={chainHire.enabled ? (Date.now() + (liveCooldowns?.offsetMs ?? 0)) / 1000 : undefined}
            presence={livePresence}
            syncStatus={syncStatus}
            revengeExpiryByTarget={revengeExpiryByTarget}
            onRevenge={() => navigate("rivals")}
          />
        )}

        {activePage === "guide" && <GuidePanel onNavigate={navigate} />}

        {isLegalPage(activePage) && <LegalPages page={activePage} onNavigate={navigate} />}
              </>)}
</main>

      <footer className="site-footer" aria-label="Legal and Copyright">
        <div className="footer-links">
          <a className="game-home-link" href="/">Home</a>
          <span aria-hidden="true">·</span>
          {judges ? (<button
            type="button"
            className={`footer-link ${activePage === "terms" ? "active" : ""}`}
            onClick={() => navigate("terms")}
          >
            Terms of Service
          </button>) : (<a className="footer-link" href="/terms">Terms of Service</a>)}
          <span aria-hidden="true">·</span>
          {judges ? (<button
            type="button"
            className={`footer-link ${activePage === "privacy" ? "active" : ""}`}
            onClick={() => navigate("privacy")}
          >
            Privacy Policy
          </button>) : (<a className="footer-link" href="/privacy">Privacy Policy</a>)}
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


      <UsernameGate
        open={
          !judges && !showProfileLink &&
          ((wallet.connected && account.configured && !liveReady && !(google.signedIn && google.username)) ||
            (google.signedIn && !google.username && !liveReady))
        }
        walletConnected={!judges && (wallet.connected || (google.signedIn && browserHasWallet))}
        freighterMode={wallet.mode === "freighter"}
        canSign={canSignMessages()}
        authenticated={account.authenticated}
        busy={authBusy}
        error={authError}
        onSignIn={() => {
          void handleSignIn();
        }}
        onClaimed={!browserHasWallet && google.signedIn ? (u) => handleGoogleClaimed(u) : handleClaimed}
        onDisconnect={handleGateDisconnect}
        googleEnabled={google.enabled}
        googleSignedIn={google.signedIn}
        googleUsernameExpected={!judges && google.signedIn}
        googleOnly={!browserHasWallet && google.signedIn}
        onGoogleSignIn={beginGoogleSignIn}
        onGoogleSignOut={() => {
          void signOutGoogle().then(() => setGoogle((prev) => ({ ...prev, signedIn: false, username: null, linkedWallet: false })));
        }}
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
        google={
          judges
            ? undefined
            : {
                enabled: google.enabled,
                signedIn: google.signedIn,
                username: google.username,
                linkedWallet: google.linkedWallet,
                walletVerified: account.authenticated,
                onSignIn: beginGoogleSignIn,
                onSignOut: () => {
                  void signOutGoogle().then(() => setGoogle((prev) => ({ ...prev, signedIn: false, username: null, linkedWallet: false })));
                },
                onLink: () => {
                  if (duplicateGoogle) {
                    setWalletModalOpen(false);
                    setMergeReopened(true);
                  } else {
                    void runProfileLink(false);
                  }
                },
                message: googleMsg,
              }
        }
      />
    </div>
  );
};
