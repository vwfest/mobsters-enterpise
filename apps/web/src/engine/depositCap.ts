/**
 * Website-only $1,000 per-player per-round deposit cap (UI enforcement only;
 * direct contract calls bypass it). Amounts are USDC stroops (1 USDC = 10,000,000).
 */
export const STROOPS_PER_USDC = 10_000_000n;
export const ROUND_DEPOSIT_CAP_STROOPS = 1_000n * STROOPS_PER_USDC;
export const ROUND_LIMIT_LABEL = "Round limit reached ($1,000)";

export interface DepositEventLike {
  roundId: number;
  owner: string;
  amountStroops: bigint;
}

function nonNeg(v: bigint): bigint {
  return typeof v === "bigint" && v > 0n ? v : 0n;
}

/** Cumulative deposits for one player in one round. Withdrawals never reduce it. */
export function sumDepositsForRound(events: readonly DepositEventLike[], owner: string, roundId: number): bigint {
  let total = 0n;
  for (const e of events) {
    if (!e || e.owner !== owner || e.roundId !== roundId) continue;
    total += nonNeg(e.amountStroops);
  }
  return total;
}

/**
 * Combines the contract-event total (preferred, cannot be faked from the browser)
 * with the server-side record. Uses the larger so neither source can under-report.
 */
export function combineDepositTotals(eventTotal: bigint | null, serverTotal: bigint | null): bigint {
  const a = eventTotal === null ? 0n : nonNeg(eventTotal);
  const b = serverTotal === null ? 0n : nonNeg(serverTotal);
  return a > b ? a : b;
}

export function remainingRoom(deposited: bigint): bigint {
  const d = nonNeg(deposited);
  return d >= ROUND_DEPOSIT_CAP_STROOPS ? 0n : ROUND_DEPOSIT_CAP_STROOPS - d;
}

export function isCapReached(deposited: bigint): boolean {
  return remainingRoom(deposited) === 0n;
}

/** True only if a positive deposit keeps the cumulative total at or under the cap. */
export function canDeposit(deposited: bigint, amount: bigint): boolean {
  if (typeof amount !== "bigint" || amount <= 0n) return false;
  return nonNeg(deposited) + amount <= ROUND_DEPOSIT_CAP_STROOPS;
}

/** Clamps a requested amount to the remaining room (0 when the cap is reached). */
export function clampDeposit(deposited: bigint, amount: bigint): bigint {
  const room = remainingRoom(deposited);
  if (typeof amount !== "bigint" || amount <= 0n) return 0n;
  return amount > room ? room : amount;
}

export interface CapSnapshot {
  roundId: number;
  deposited: bigint;
  /** Monotonic version so a stale tab cannot overwrite a newer total with an older one. */
  version: number;
}

/** Merges snapshots: a different (newer) round replaces; same round keeps the max total. Stale rounds are ignored. */
export function mergeCapSnapshot(current: CapSnapshot | null, incoming: CapSnapshot): CapSnapshot {
  if (!current) return incoming;
  if (incoming.roundId > current.roundId) return incoming;
  if (incoming.roundId < current.roundId) return current;
  return {
    roundId: current.roundId,
    deposited: incoming.deposited > current.deposited ? incoming.deposited : current.deposited,
    version: Math.max(current.version, incoming.version) + 0,
  };
}

export function formatUsdcShort(stroops: bigint): string {
  const whole = stroops / STROOPS_PER_USDC;
  const frac = stroops % STROOPS_PER_USDC;
  if (frac === 0n) return "$" + whole.toLocaleString("en-US");
  return "$" + whole.toLocaleString("en-US") + "." + frac.toString().padStart(7, "0").replace(/0+$/, "");
}
