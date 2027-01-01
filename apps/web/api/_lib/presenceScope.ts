import { GAME_CONTRACT } from "./txGuard.js";

export const PRESENCE_TTL_MS = 10 * 60_000;
export const PRESENCE_FUTURE_SKEW_MS = 60_000;

const WALLET_RE = /^G[A-Z2-7]{55}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

/** Parse only real ISO timestamps with an explicit timezone, as returned by Supabase. */
export function parsePresenceTime(value: unknown): number | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const m = ISO_RE.exec(value);
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > days ||
      Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6]) > 59) return null;
  const zone = m[7];
  if (zone !== "Z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function isCurrentPresenceTime(ms: number | null, nowMs: number): ms is number {
  return ms !== null && Number.isFinite(ms) && Number.isFinite(nowMs) &&
    ms > 0 && ms <= nowMs + PRESENCE_FUTURE_SKEW_MS && nowMs - ms < PRESENCE_TTL_MS;
}

export function isRemovedPresence(row: Record<string, unknown>): boolean {
  for (const key of ["deleted", "is_deleted", "retired"]) {
    if (row[key] !== undefined && row[key] !== null && row[key] !== false) return true;
  }
  return (row.deleted_at !== undefined && row.deleted_at !== null) ||
    (row.retired_at !== undefined && row.retired_at !== null);
}

export function hasConflictingContract(row: Record<string, unknown>, contract: string = GAME_CONTRACT): boolean {
  if (row.contract_id !== undefined && row.contract_id !== contract) return true;
  if (row.contract !== undefined && row.contract !== contract) return true;
  if (row.version !== undefined && row.version !== 2) return true;
  return false;
}

// The existing me_presence table has no contract column and limits player_id to 80
// characters from [A-Za-z0-9_-]. Prefixing the key scopes each heartbeat without a
// migration, leaves legacy rows untouched, and gives Google players a DB-safe key.
// Longest key: "pv2" (3) + 20 hash chars + "-" (1) + wallet (56) = 80.
const prefixes = new Map<string, Promise<string>>();
export function presencePrefix(contract: string = GAME_CONTRACT): Promise<string> {
  let p = prefixes.get(contract);
  if (!p) {
    p = crypto.subtle.digest("SHA-256", new TextEncoder().encode("mobsters-presence-v2:" + contract)).then((digest) => {
      const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      return "pv2" + hex.slice(0, 20) + "-";
    });
    prefixes.set(contract, p);
  }
  return p;
}

export function encodePresenceId(identity: string, prefix: string): string | null {
  let encoded: string;
  if (WALLET_RE.test(identity)) encoded = prefix + identity;
  else if (identity.startsWith("google:") && UUID_RE.test(identity.slice(7))) encoded = prefix + "g-" + identity.slice(7);
  else return null;
  return encoded.length <= 80 ? encoded : null;
}

export function decodePresenceId(stored: unknown, prefix: string): string | null {
  if (typeof stored !== "string" || stored.length > 80 || !stored.startsWith(prefix)) return null;
  const rest = stored.slice(prefix.length);
  if (WALLET_RE.test(rest)) return rest;
  if (rest.startsWith("g-") && UUID_RE.test(rest.slice(2))) return "google:" + rest.slice(2);
  return null;
}
