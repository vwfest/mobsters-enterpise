import { decodeScVal, encodeStellarAccount, type Scv } from "./eventXdr.js";
import { rivalId } from "./rivalTargets.js";

export interface PublicAttackCooldown {
  /** Opaque, round-scoped rival id (same ids as /api/auth?rivals=1). */
  id: string;
  /** Ledger close time of the viewer's latest raid on this rival, in seconds. */
  lastAttackAt: number;
}

const MAX_TS = 8_640_000_000_000;

function topic(ev: Record<string, unknown>, index: number): Scv | null {
  const t = ev.topic;
  return Array.isArray(t) && typeof t[index] === "string" ? decodeScVal(t[index] as string) : null;
}

/**
 * Latest raid by the signed-in viewer against each listed rival in the current round.
 * Uses events already fetched for the feed; no wallet addresses are returned.
 * If any raid on a rival lacks a valid ledger time, that rival is omitted (fail to the generic message).
 */
export async function publicAttackCooldowns(
  events: unknown,
  listed: { owners: Map<string, boolean>; roundId: number } | null,
  viewer: string,
  key: Uint8Array | null,
): Promise<PublicAttackCooldown[]> {
  if (!Array.isArray(events) || !listed || !viewer || !key) return [];
  const latest = new Map<string, number | null>();
  for (const raw of events) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const ev = raw as Record<string, unknown>;
    if (!Array.isArray(ev.topic) || ev.topic.length < 4) continue;
    const head = topic(ev, 0);
    if (!head || (head.t !== "symbol" && head.t !== "string") || head.v !== "attack_resolved_event") continue;
    const round = topic(ev, 1);
    if (!round || round.t !== "u32" || round.v !== listed.roundId) continue;
    const atk = topic(ev, 2);
    if (!atk || atk.t !== "account" || encodeStellarAccount(atk.v) !== viewer) continue;
    const def = topic(ev, 3);
    if (!def || def.t !== "account") continue;
    const defender = encodeStellarAccount(def.v);
    if (defender === viewer || !listed.owners.has(defender)) continue;
    const ms = typeof ev.ledgerClosedAt === "string" ? Date.parse(ev.ledgerClosedAt) : NaN;
    const ts = Math.floor(ms / 1000);
    const prev = latest.get(defender);
    if (!Number.isSafeInteger(ts) || ts <= 0 || ts > MAX_TS || prev === null) {
      latest.set(defender, null);
      continue;
    }
    if (prev === undefined || ts > prev) latest.set(defender, ts);
  }
  const out: PublicAttackCooldown[] = [];
  for (const [defender, lastAttackAt] of latest) {
    if (lastAttackAt === null) continue;
    out.push({ id: await rivalId(key, listed.roundId, defender), lastAttackAt });
  }
  return out;
}
