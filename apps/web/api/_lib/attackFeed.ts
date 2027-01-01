import { decodeScVal, encodeStellarAccount, type Scv } from "./eventXdr.js";

export interface FeedLosses {
  hitmen: number;
  thugs: number;
  bodyguards: number;
}

/** Current public tiers, used because attack events do not record tiers. */
export interface FeedTiers {
  tiers: Map<string, number>;
  roundId: number;
}

function lossesOf(v: Scv | undefined): FeedLosses | null {
  if (!v || v.t !== "map") return null;
  const out: FeedLosses = { hitmen: 0, thugs: 0, bodyguards: 0 };
  for (const k of ["hitmen", "thugs", "bodyguards"] as const) {
    const x = v.v.get(k);
    if (!x || x.t !== "u32" || !Number.isSafeInteger(x.v) || x.v < 0) return null;
    out[k] = x.v;
  }
  return out;
}

export interface FeedAttack {
  /** Current public tier; absent when unknown. Raid events themselves do not contain tiers. */
  attackerTier?: number;
  defenderTier?: number;
  attackerLosses?: FeedLosses;
  defenderLosses?: FeedLosses;
  id: string;
  timestamp: number;
  attackerName: string;
  defenderName: string;
  method: "hack" | "invade" | "driveby";
  attackerWon: boolean;
  cashStolen: string;
  /** True only when the signed-in viewer's own enterprise was the defender (and not the attacker). */
  incoming?: boolean;
  /** True only when the signed-in viewer's own enterprise was the attacker. */
  outgoing?: boolean;
}

function methodOf(v: Scv | undefined): FeedAttack["method"] | null {
  if (!v) return null;
  let raw = "";
  if (v.t === "symbol" || v.t === "string") raw = v.v;
  else if (v.t === "vec" && v.v[0] && (v.v[0].t === "symbol" || v.v[0].t === "string")) raw = v.v[0].v;
  else if (v.t === "u32") {
    // The v2 contract stores AttackMethod as a unit enum, which Soroban encodes as a bare u32:
    // Hack = 0, InvadeHq = 1, DriveBy = 2. Unknown codes are dropped (fail closed).
    return v.v === 0 ? "hack" : v.v === 1 ? "invade" : v.v === 2 ? "driveby" : null;
  }
  const s = raw.toLowerCase().replace(/[^a-z]/g, "");
  if (s.includes("hack")) return "hack";
  if (s.includes("invade")) return "invade";
  if (s.includes("drive")) return "driveby";
  return null;
}

/** Parse one RPC event. Malformed events are dropped. Addresses are replaced with names. */
export function parseAttackEvent(e: unknown, names: Map<string, string>, viewer?: string | null, current?: FeedTiers | null): FeedAttack | null {
  if (!e || typeof e !== "object") return null;
  const ev = e as Record<string, unknown>;
  if (!Array.isArray(ev.topic) || ev.topic.length < 4 || typeof ev.value !== "string") return null;
  const head = typeof ev.topic[0] === "string" ? decodeScVal(ev.topic[0]) : null;
  if (!head || (head.t !== "symbol" && head.t !== "string") || head.v !== "attack_resolved_event") return null;
  const atk = typeof ev.topic[2] === "string" ? decodeScVal(ev.topic[2]) : null;
  const def = typeof ev.topic[3] === "string" ? decodeScVal(ev.topic[3]) : null;
  if (!atk || atk.t !== "account" || !def || def.t !== "account") return null;
  const value = decodeScVal(ev.value);
  if (!value || value.t !== "map") return null;
  const method = methodOf(value.v.get("method"));
  const won = value.v.get("attacker_won");
  if (!method || !won || won.t !== "bool") return null;
  const attackerAddress = encodeStellarAccount(atk.v);
  const defenderAddress = encodeStellarAccount(def.v);
  const stolen = value.v.get("cash_stolen");
  const attackerLosses = lossesOf(value.v.get("attacker_losses"));
  const defenderLosses = lossesOf(value.v.get("defender_losses"));
  const round = typeof ev.topic[1] === "string" ? decodeScVal(ev.topic[1]) : null;
  const sameRound = Boolean(current && round && round.t === "u32" && round.v === current.roundId);
  const attackerTier = sameRound ? current!.tiers.get(attackerAddress) : undefined;
  const defenderTier = sameRound ? current!.tiers.get(defenderAddress) : undefined;
  const ts = typeof ev.ledgerClosedAt === "string" ? Math.floor(Date.parse(ev.ledgerClosedAt) / 1000) : 0;
  if (!Number.isFinite(ts) || ts <= 0) return null;
  return {
    id: typeof ev.id === "string" && ev.id.length < 80 ? ev.id : "attack-" + ts,
    timestamp: ts,
    attackerName: names.get(attackerAddress) ?? "Unknown syndicate",
    defenderName: names.get(defenderAddress) ?? "Unknown syndicate",
    method,
    attackerWon: won.v,
    cashStolen: stolen && stolen.t === "i128" && stolen.v >= 0n ? stolen.v.toString() : "0",
    ...(attackerTier !== undefined ? { attackerTier } : {}),
    ...(defenderTier !== undefined ? { defenderTier } : {}),
    ...(attackerLosses ? { attackerLosses } : {}),
    ...(defenderLosses ? { defenderLosses } : {}),
    ...(typeof viewer === "string" && viewer
      ? {
          incoming: defenderAddress === viewer && attackerAddress !== viewer,
          outgoing: attackerAddress === viewer,
        }
      : {}),
  };
}

export function attacksFromEvents(events: unknown, names: Map<string, string>, viewer?: string | null, current?: FeedTiers | null): FeedAttack[] {
  if (!Array.isArray(events)) return [];
  const out: FeedAttack[] = [];
  for (const e of events) {
    const parsed = parseAttackEvent(e, names, viewer, current);
    if (parsed) out.push(parsed);
  }
  out.sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1));
  return out.slice(0, 100);
}
