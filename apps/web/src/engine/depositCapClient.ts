/** Client access to the website-only round deposit cap. */
import { isJudgesPath } from "./judgesDemo";
import { mergeCapSnapshot, type CapSnapshot } from "./depositCap";
import { contractKey } from "./saveVersion";

export const CAP_STORAGE_KEY = contractKey("mobsters_enterpise_deposit_cap_v1");
export const CAP_CHANNEL = contractKey("mobsters_enterpise_deposit_cap");

export async function fetchDepositCap(custodial = false): Promise<CapSnapshot | null> {
  if (isJudgesPath() || typeof fetch !== "function") return null;
  try {
    const res = await fetch(custodial ? "/api/deposit-cap?mode=custodial" : "/api/deposit-cap", { method: "GET", credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const d = (await res.json()) as Record<string, unknown>;
    if (d.configured !== true || typeof d.round_id !== "number" || typeof d.deposited_stroops !== "string") return null;
    if (!/^[0-9]{1,20}$/.test(d.deposited_stroops)) return null;
    return { roundId: d.round_id, deposited: BigInt(d.deposited_stroops), version: Date.now() };
  } catch {
    return null;
  }
}

export async function recordDeposit(amount: bigint): Promise<CapSnapshot | null> {
  if (isJudgesPath() || typeof fetch !== "function" || amount <= 0n) return null;
  try {
    const res = await fetch("/api/deposit-cap", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount_stroops: amount.toString() }),
    });
    if (!res.ok) return null;
    const d = (await res.json()) as Record<string, unknown>;
    if (d.configured !== true || typeof d.round_id !== "number" || typeof d.deposited_stroops !== "string") return null;
    return { roundId: d.round_id, deposited: BigInt(d.deposited_stroops), version: Date.now() };
  } catch {
    return null;
  }
}

/** Local (not signed-in) fallback, shared across tabs through localStorage. */
export function loadLocalCap(roundId: number, storage: Storage | null = typeof localStorage !== "undefined" ? localStorage : null): CapSnapshot {
  const fresh = { roundId, deposited: 0n, version: 0 };
  if (!storage) return fresh;
  try {
    const raw = storage.getItem(CAP_STORAGE_KEY);
    if (!raw || raw.length > 512) return fresh;
    const p = JSON.parse(raw) as { roundId?: unknown; deposited?: unknown };
    if (typeof p.roundId !== "number" || typeof p.deposited !== "string" || !/^[0-9]{1,20}$/.test(p.deposited)) return fresh;
    if (p.roundId !== roundId) return fresh; // new round resets the cap
    return { roundId, deposited: BigInt(p.deposited), version: 0 };
  } catch {
    return fresh;
  }
}

export function saveLocalCap(snap: CapSnapshot, storage: Storage | null = typeof localStorage !== "undefined" ? localStorage : null): void {
  if (!storage) return;
  try {
    const prev = loadLocalCap(snap.roundId, storage);
    const merged = mergeCapSnapshot(prev, snap);
    storage.setItem(CAP_STORAGE_KEY, JSON.stringify({ roundId: merged.roundId, deposited: merged.deposited.toString() }));
  } catch {
    /* ignore */
  }
}
