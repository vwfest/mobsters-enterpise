import type { FogOfWarView } from "./gameEngine";
import type { RankTier } from "./constants";

export interface LiveRival {
  id: string;
  name: string;
  rankTier: number;
  protectionUntil: number;
  wins: number;
  losses: number;
  settled: boolean;
  shielded: boolean;
}

const ADDRESS = /G[A-Z2-7]{55}/;

export function parseLiveRivals(v: unknown): LiveRival[] | null {
  if (!Array.isArray(v) || v.length > 500) return null;
  const out: LiveRival[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!item || typeof item !== "object") return null;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !/^r_[A-Za-z0-9_-]{22}$/.test(r.id)) return null;
    if (seen.has(r.id)) return null;
    seen.add(r.id);
    if (typeof r.name !== "string" || r.name.length > 64 || ADDRESS.test(r.name)) return null;
    if (typeof r.rankTier !== "number" || r.rankTier < 1 || r.rankTier > 5) return null;
    for (const k of ["protectionUntil", "wins", "losses"]) {
      if (typeof r[k] !== "number" || !Number.isSafeInteger(r[k]) || (r[k] as number) < 0) return null;
    }
    if (typeof r.settled !== "boolean" || typeof r.shielded !== "boolean") return null;
    if ("owner" in r || "address" in r) return null;
    out.push({
      id: r.id,
      name: r.name,
      rankTier: r.rankTier,
      protectionUntil: r.protectionUntil as number,
      wins: r.wins as number,
      losses: r.losses as number,
      settled: r.settled,
      shielded: r.shielded,
    });
  }
  return out;
}

/** Replace the practice directory with chain rivals. Null means still loading or unavailable: show none. */
export function applyLiveRivals(view: FogOfWarView, rivals: LiveRival[] | null): FogOfWarView {
  const directory = (rivals ?? []).map((r) => {
    const rankTier = r.rankTier as RankTier;
    const canRaidByRank = view.myRankTier <= rankTier + 1;
    return {
      publicInfo: {
        id: r.id,
        name: r.name,
        roundId: view.roundId,
        protectionUntil: r.protectionUntil,
        settled: r.settled,
        wins: r.wins,
        losses: r.losses,
        rankTier,
        attackBoostUntil: 0,
        defenseBoostUntil: 0,
      },
      isSelf: false,
      protectionActive: r.shielded,
      intel: null,
      canRaidByRank,
      rankStatus: (!canRaidByRank ? "protected" : rankTier > view.myRankTier ? "punching_up" : "in_range") as "in_range" | "punching_up" | "protected",
    };
  });
  return { ...view, directory };
}

/** Return the selected server-issued rival id, or null if that row is no longer listed. */
export function liveRivalTarget(view: FogOfWarView | null, targetId: string): string | null {
  const row = view?.directory.find((d) => !d.isSelf && d.publicInfo.id === targetId);
  return row && /^r_[A-Za-z0-9_-]{22}$/.test(row.publicInfo.id) ? row.publicInfo.id : null;
}
