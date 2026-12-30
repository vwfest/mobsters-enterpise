import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TURN_CYCLE_SECS } from "./constants";
import { fetchChainHireState, type ChainHireState } from "./maxHire";

export interface HireSnapshot {
  identity: string;
  state: ChainHireState | null;
  receivedAt: number;
}

/** Discards reads that started before an action or before a newer read. */
export function createChainHireStore(
  load: () => Promise<ChainHireState | null>,
  publish: (snapshot: HireSnapshot | null) => void
) {
  let identity: string | null = null;
  let generation = 0;
  let epoch = 0;
  let active = 0;

  return {
    setIdentity(next: string | null) {
      identity = next;
      active = 0;
      epoch++;
      generation++;
      publish(null);
    },
    beginAction() {
      active++;
      generation++;
      return epoch;
    },
    async refresh(actionEpoch?: number): Promise<ChainHireState | null> {
      if (actionEpoch !== undefined) {
        if (actionEpoch !== epoch) return null;
        active = Math.max(0, active - 1);
      }
      if (identity === null) return null;
      if (active > 0) return null;
      const current = identity;
      const gen = ++generation;
      let state: ChainHireState | null = null;
      try { state = await load(); } catch { state = null; }
      if (gen !== generation || current !== identity) return null;
      publish({ identity: current, state, receivedAt: performance.now() });
      return state;
    },
    busy() { return active > 0; },
  };
}

export function useChainHire(identity: string | null) {
  const [snapshot, setSnapshot] = useState<HireSnapshot | null>(null);
  const storeRef = useRef<ReturnType<typeof createChainHireStore> | null>(null);
  if (!storeRef.current) storeRef.current = createChainHireStore(fetchChainHireState, setSnapshot);
  const store = storeRef.current;

  useEffect(() => {
    store.setIdentity(identity);
    if (identity === null) return () => store.setIdentity(null);
    void store.refresh();
    const refresh = () => {
      if (document.visibilityState !== "hidden" && !store.busy()) void store.refresh();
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
  }), [identity, state, current?.receivedAt, refresh, store]);
}
