import { ATTACK_PAIR_COOLDOWN_SECS } from "./constants";
import { alertTimeAgo } from "./raidAlerts";

export const ATTACK_COOLDOWN_FALLBACK = "You already raided this target within the last hour.";
const MAX_TS = 8_640_000_000_000;
const RIVAL_ID = /^r_[A-Za-z0-9_-]{22}$/;

export interface CooldownData {
  byTarget: Map<string, number>;
  /** Server time minus this device's time, in milliseconds. */
  offsetMs: number;
  roundId: number | null;
}

export interface CooldownStatus {
  remainingSecs: number;
  readyAt: number;
}

export function isValidTimestamp(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= MAX_TS;
}

export function isAttackCooldownError(error: unknown): boolean {
  if (typeof error !== "string") return false;
  return error === ATTACK_COOLDOWN_FALLBACK ||
    /Error\(Contract, #29\)/.test(error) ||
    /\bAttackCooldownActive\b/.test(error);
}

/** Contract rule: blocked while ledger time < last raid + 3,600s; allowed at exactly 3,600s. */
export function attackCooldownStatus(lastAttackAt: unknown, nowSec: number): CooldownStatus | null {
  if (!isValidTimestamp(lastAttackAt) || typeof nowSec !== "number" || !Number.isFinite(nowSec)) return null;
  const readyAt = lastAttackAt + ATTACK_PAIR_COOLDOWN_SECS;
  if (readyAt > MAX_TS || nowSec >= readyAt) return null;
  // A device clock behind the chain can put the raid in the future. Never claim more than a full cooldown
  // for a small skew; a timestamp far in the future is not reliable enough to show.
  if (lastAttackAt - nowSec > ATTACK_PAIR_COOLDOWN_SECS) return null;
  const remainingSecs = Math.min(ATTACK_PAIR_COOLDOWN_SECS, Math.ceil(readyAt - nowSec));
  return { remainingSecs, readyAt };
}

export function formatRaidCountdown(seconds: unknown): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return "0s";
  const s = Math.ceil(seconds);
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return m > 0 ? `${m}m ${rest}s` : `${rest}s`;
}

export function formatAttackCooldown(
  targetName: string,
  lastAttackAt: unknown,
  nowSec: number,
  options: { timeZone?: string; fallback?: string } = {},
): string {
  const fallback = options.fallback ?? ATTACK_COOLDOWN_FALLBACK;
  const status = attackCooldownStatus(lastAttackAt, nowSec);
  if (!status) return fallback;
  try {
    const d = new Date(status.readyAt * 1000);
    if (Number.isNaN(d.getTime())) return fallback;
    const time = d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    }).replace(/\u202f/g, " ");
    const name = typeof targetName === "string" && targetName.trim() ? targetName.slice(0, 64) : "this rival";
    return `Cooldown: you can raid ${name} again in ${formatRaidCountdown(status.remainingSecs)} (at ${time})`;
  } catch {
    return fallback;
  }
}

export function parseCooldownData(v: unknown, clientNowMs: number): CooldownData {
  const byTarget = new Map<string, number>();
  const d = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
  if (Array.isArray(d.cooldowns)) {
    const invalid = new Set<string>();
    for (const item of d.cooldowns.slice(0, 500)) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const r = item as Record<string, unknown>;
      if (typeof r.id !== "string" || !RIVAL_ID.test(r.id)) continue;
      if (!isValidTimestamp(r.lastAttackAt) || "attacker" in r || "defender" in r || "address" in r || "owner" in r) {
        invalid.add(r.id);
        continue;
      }
      const prev = byTarget.get(r.id) ?? 0;
      if (r.lastAttackAt > prev) byTarget.set(r.id, r.lastAttackAt);
    }
    for (const id of invalid) byTarget.delete(id);
  }
  const server = d.serverNowMs;
  const offsetMs =
    typeof server === "number" && Number.isFinite(server) && server > 0 && Number.isFinite(clientNowMs)
      ? server - clientNowMs
      : 0;
  const roundId = typeof d.roundId === "number" && Number.isSafeInteger(d.roundId) ? d.roundId : null;
  return { byTarget, offsetMs, roundId };
}

/** Refreshes the existing same-origin feed after a rejected raid. Never throws. */
export async function fetchCooldownData(fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<CooldownData | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const started = Date.now();
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, timeoutMs);
    });
    const load = (async () => {
      const r = await fetchImpl("/api/auth?feed=1", { credentials: "same-origin", cache: "no-store", signal: controller.signal });
      if (!r.ok) return null;
      const body: unknown = await r.json();
      const ended = Date.now();
      return parseCooldownData(body, started + Math.max(0, ended - started) / 2);
    })().catch(() => null);
    return await Promise.race([load, timeout]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function cooldownErrorMessage(
  targetName: string,
  targetId: string,
  data: CooldownData | null,
  clientNowMs: number,
): string {
  if (!data) return ATTACK_COOLDOWN_FALLBACK;
  return formatAttackCooldown(targetName, data.byTarget.get(targetId), (clientNowMs + data.offsetMs) / 1000);
}

export function formatPastAttackTime(absolute: string, nowSec: number, timestamp: number): string {
  if (!isValidTimestamp(timestamp) || !Number.isFinite(nowSec)) return absolute;
  return `${absolute} · ${alertTimeAgo(nowSec, timestamp)}`;
}
