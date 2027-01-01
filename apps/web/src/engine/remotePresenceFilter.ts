import type { RankTier } from "./constants";
import { currentPresenceTime } from "./presence";
import { TESTNET_MANIFEST } from "./testnet";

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

export interface FilteredRemotePresence {
  player_id: string;
  enterprise_name: string;
  rank_tier: RankTier;
  network_mode: "testnet" | "sandbox";
  last_seen_at: string;
}

/** Linear-time filter and deduplication. Returns only public Fog-of-War-safe fields. */
export function filterRemotePresence(rows: unknown, nowMs: number): FilteredRemotePresence[] {
  if (!Array.isArray(rows) || !Number.isFinite(nowMs)) return [];
  const byId = new Map<string, { player: FilteredRemotePresence; seen: number }>();
  for (const raw of rows) {
    try {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const r = raw as Record<string, unknown>;
      if (typeof r.player_id !== "string" || r.player_id.length < 3 || r.player_id.length > 80) continue;
      if (!/^[A-Za-z0-9_-]+$/.test(r.player_id)) continue;
      if (typeof r.enterprise_name !== "string" || !r.enterprise_name.trim()) continue;
      if (typeof r.rank_tier !== "number" || !Number.isInteger(r.rank_tier) || r.rank_tier < 1 || r.rank_tier > 5) continue;
      if (r.network_mode !== "testnet" && r.network_mode !== "sandbox") continue;
      if (r.contract_id !== undefined && r.contract_id !== TESTNET_MANIFEST.contractId) continue;
      if (r.contract !== undefined && r.contract !== TESTNET_MANIFEST.contractId) continue;
      if (r.version !== undefined && r.version !== 2) continue;
      if ([r.deleted, r.is_deleted, r.retired].some((v) => v !== undefined && v !== null && v !== false)) continue;
      if (r.deleted_at != null || r.retired_at != null) continue;
      const seen = parsePresenceTime(r.last_seen_at);
      if (seen === null || currentPresenceTime(seen, nowMs) === null) continue;
      const name = r.enterprise_name.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/G[A-Z2-7]{55}/g, "Hidden").trim().slice(0, 48);
      if (!name) continue;
      const previous = byId.get(r.player_id);
      if (previous && previous.seen >= seen) continue;
      byId.set(r.player_id, {
        seen,
        player: {
          player_id: r.player_id,
          enterprise_name: name,
          rank_tier: r.rank_tier as RankTier,
          network_mode: r.network_mode,
          last_seen_at: new Date(Math.min(seen, nowMs)).toISOString(),
        },
      });
    } catch {
      // Ignore a corrupt row without hiding other valid players.
    }
  }
  return [...byId.values()].map((v) => v.player);
}
