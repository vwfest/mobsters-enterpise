import type { AttackHistoryEntry } from "./attackHistory";
import type { RankTier } from "./constants";

const ADDRESS = /G[A-Z2-7]{55}/;

/**
 * A row from /api/auth?feed=1. The server tags each on-chain attack with whether the
 * signed-in viewer's own v2 enterprise was the defender (incoming) or attacker (outgoing).
 * Missing tags mean "not mine" (fail closed).
 */
export interface LiveFeedEntry extends AttackHistoryEntry {
  incoming: boolean;
  outgoing: boolean;
}

export function parseLiveFeed(v: unknown): LiveFeedEntry[] {
  if (!Array.isArray(v)) return [];
  const out: LiveFeedEntry[] = [];
  for (const item of v.slice(0, 100)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.timestamp !== "number" || !Number.isFinite(r.timestamp)) continue;
    if (typeof r.attackerName !== "string" || typeof r.defenderName !== "string") continue;
    if (ADDRESS.test(r.attackerName) || ADDRESS.test(r.defenderName) || ADDRESS.test(r.id)) continue;
    if (r.method !== "hack" && r.method !== "invade" && r.method !== "driveby") continue;
    if (typeof r.attackerWon !== "boolean") continue;
    if (typeof r.cashStolen !== "string" || !/^[0-9]{1,39}$/.test(r.cashStolen)) continue;
    const tier = 1 as RankTier;
    out.push({
      id: r.id,
      timestamp: r.timestamp,
      attackerId: "feed-attacker",
      attackerName: r.attackerName.slice(0, 64),
      attackerTier: tier,
      defenderId: "feed-defender",
      defenderName: r.defenderName.slice(0, 64),
      defenderTier: tier,
      method: r.method,
      outcome: r.attackerWon ? "attacker_won" : "defender_held",
      usdcLootedStroops: BigInt(r.cashStolen),
      incoming: r.incoming === true && r.outgoing !== true,
      outgoing: r.outgoing === true,
      attackerLosses: { hitmen: 0, thugs: 0, bodyguards: 0 },
      defenderLosses: { hitmen: 0, thugs: 0, bodyguards: 0 },
    });
  }
  return out.sort((a, b) => b.timestamp - a.timestamp);
}
