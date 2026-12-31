import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TURN_CYCLE_SECS, UNIT_SPECS, type UnitType } from "./constants";
import { contractTurnsAt, fetchChainHireState, type ChainHireState } from "./maxHire";

export interface HireSnapshot {
  identity: string;
  state: ChainHireState | null;
  receivedAt: number;
}

export const MAX_HIRE_READ_TIMEOUT_MS = 3_000;
const PASSIVE_REFRESH_MS = 3_000;

/** Shares current reads and discards reads that started before an action. */
export function createChainHireStore(
  load: () => Promise<ChainHireState | null>,
  publish: (snapshot: HireSnapshot | null) => void
) {
  let identity: string | null = null;
  let generation = 0;
  let epoch = 0;
  let active = 0;
  let latest: HireSnapshot | null = null;
  let inflight: { generation: number; promise: Promise<ChainHireState | null> } | null = null;
  let fresh = false;

  const update = (snapshot: HireSnapshot | null) => {
    latest = snapshot;
    publish(snapshot);
  };

  function refresh(actionEpoch?: number): Promise<ChainHireState | null> {
    if (actionEpoch !== undefined) {
      if (actionEpoch !== epoch) return Promise.resolve(null);
      active = Math.max(0, active - 1);
    }
    if (identity === null || active > 0) return Promise.resolve(null);
    if (actionEpoch === undefined && inflight?.generation === generation) return inflight.promise;
    const current = identity;
    const gen = ++generation;
    const promise = (async () => {
      let state: ChainHireState | null = null;
      try { state = await load(); } catch { state = null; }
      if (inflight?.generation === gen) inflight = null;
      if (gen !== generation || current !== identity) return null;
      fresh = state !== null;
      update({ identity: current, state, receivedAt: performance.now() });
      return state;
    })();
    inflight = { generation: gen, promise };
    return promise;
  }

  return {
    setIdentity(next: string | null) {
      identity = next;
      active = 0;
      epoch++;
      generation++;
      inflight = null;
      fresh = false;
      update(null);
    },
    beginAction() {
      active++;
      generation++;
      inflight = null;
      fresh = false;
      return epoch;
    },
    /** Immediately show the conservative cost of a confirmed hire while the background read runs. */
    recordHire(actionEpoch: number, unit: UnitType, amount: number) {
      const s = latest?.state;
      if (actionEpoch !== epoch || !latest || !s) return;
      const cycles = Math.max(0, Math.floor((Math.min(s.ledgerTime, s.roundEnd) - s.lastTurnTs) / TURN_CYCLE_SECS));
      const turns = Math.max(0, contractTurnsAt(s, s.ledgerTime) - amount * UNIT_SPECS[unit].turnCost);
      const remaining = BigInt(s.cash) - BigInt(amount) * BigInt(s.hireUsdcCost);
      const locked = BigInt(s.lockedCash);
      const key = unit === "hitman" ? "hitmen" : unit === "thug" ? "thugs" : "bodyguards";
      fresh = false;
      update({
        ...latest,
        state: {
          ...s,
          turns,
          lastTurnTs: s.lastTurnTs + cycles * TURN_CYCLE_SECS,
          pendingBonusTurns: cycles > 0 ? 0 : s.pendingBonusTurns,
          cash: (remaining < locked ? locked : remaining).toString(),
          [key]: Math.min(4_294_967_295, s[key] + amount),
        },
      });
    },
    refresh,
    refreshRecent() {
      if (fresh && latest && performance.now() - latest.receivedAt < PASSIVE_REFRESH_MS) return Promise.resolve(latest.state);
      return refresh();
    },
    checkForMax(timeoutMs = MAX_HIRE_READ_TIMEOUT_MS): Promise<ChainHireState | null> {
      const pending = refresh();
      const gen = generation;
      const current = identity;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (gen === generation && current === identity && current !== null) {
            generation++;
            inflight = null;
            fresh = false;
            update({ identity: current, state: null, receivedAt: performance.now() });
          }
          resolve(null);
        }, timeoutMs);
        void pending.then((state) => {
          clearTimeout(timer);
          resolve(state);
        });
      });
    },
    busy() { return active > 0; },
  };
}

export function useChainHire(identity: string | null, wallet = false) {
  const [snapshot, setSnapshot] = useState<HireSnapshot | null>(null);
  const storeRef = useRef<ReturnType<typeof createChainHireStore> | null>(null);
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  if (!storeRef.current) storeRef.current = createChainHireStore(() => fetchChainHireState(walletRef.current), setSnapshot);
  const store = storeRef.current;

  useEffect(() => {
    store.setIdentity(identity);
    if (identity === null) return () => store.setIdentity(null);
    void store.refresh();
    const refresh = () => {
      if (document.visibilityState !== "hidden" && !store.busy()) void store.refreshRecent();
    };
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
      store.setIdentity(null);
    };
  }, [identity, store]);

  const current = identity !== null && snapshot?.identity === identity ? snapshot : null;
  const state = current?.state ?? null;

  // Ledger time, not the browser clock, decides when new turns become spendable.
  useEffect(() => {
    if (!current?.state || identity === null) return;
    const s = current.state;
    const elapsed = Math.max(0, s.ledgerTime - s.lastTurnTs);
    const until = TURN_CYCLE_SECS - (elapsed % TURN_CYCLE_SECS);
    let delayMs = Math.max(0, until * 1000 - (performance.now() - current.receivedAt)) + 1000;
    if (s.ledgerTime + until >= s.roundEnd) {
      delayMs = Math.max(0, (s.roundEnd - s.ledgerTime) * 1000 - (performance.now() - current.receivedAt)) + 1000;
    }
    if (s.ledgerTime >= s.roundEnd) return;
    const timer = window.setTimeout(() => {
      if (!store.busy()) void store.refresh();
    }, Math.max(1000, delayMs));
    return () => window.clearTimeout(timer);
  }, [current, identity, store]);

  const refresh = useCallback((actionEpoch?: number) => store.refresh(actionEpoch), [store]);
  return useMemo(() => ({
    enabled: identity !== null,
    state,
    receivedAt: current?.receivedAt ?? 0,
    refresh,
    beginAction: store.beginAction,
    recordHire: store.recordHire,
    checkForMax: store.checkForMax,
  }), [identity, state, current?.receivedAt, refresh, store]);
}
