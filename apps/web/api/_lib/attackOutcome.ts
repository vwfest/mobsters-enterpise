import { decodeContractEvent, encodeStellarAccount, type Scv } from "./eventXdr.js";
import { GAME_CONTRACT } from "./txGuard.js";

/**
 * Outcome of one confirmed on-chain raid, read from the transaction's own
 * attack_resolved_event. Only public combat facts are returned; no addresses.
 */
export interface AttackOutcomeSummary {
  attacker_won: boolean;
  cash_stolen: string;
  jackpot_payout: string;
  attack_power: string;
  method: "hack" | "invade" | "driveby";
  revenge_used: boolean;
  attacker_losses: { hitmen: number; thugs: number; bodyguards: number };
  defender_losses: { hitmen: number; thugs: number; bodyguards: number };
}

function units(v: Scv | undefined): { hitmen: number; thugs: number; bodyguards: number } | null {
  if (!v || v.t !== "map") return null;
  const out = { hitmen: 0, thugs: 0, bodyguards: 0 };
  for (const k of ["hitmen", "thugs", "bodyguards"] as const) {
    const x = v.v.get(k);
    if (!x || x.t !== "u32" || x.v < 0) return null;
    out[k] = x.v;
  }
  return out;
}

function amount(v: Scv | undefined): string | null {
  if (!v || v.t !== "i128" || v.v < 0n) return null;
  return v.v.toString();
}

/**
 * Finds the single attack_resolved_event emitted by the game contract in a confirmed
 * transaction where the given account is the attacker. Returns null when absent, ambiguous,
 * from another contract, or malformed, so the UI falls back to a generic confirmation.
 */
export function attackOutcomeFromTx(tx: unknown, attacker: string): AttackOutcomeSummary | null {
  if (!tx || typeof tx !== "object" || typeof attacker !== "string" || !/^G[A-Z2-7]{55}$/.test(attacker)) return null;
  const t = tx as Record<string, unknown>;
  if (t.status !== "SUCCESS") return null;
  const events = t.events;
  if (!events || typeof events !== "object") return null;
  const groups = (events as Record<string, unknown>).contractEventsXdr;
  if (!Array.isArray(groups)) return null;
  const found: AttackOutcomeSummary[] = [];
  for (const group of groups.slice(0, 8)) {
    if (!Array.isArray(group)) continue;
    for (const raw of group.slice(0, 64)) {
      const ev = decodeContractEvent(raw);
      if (!ev || ev.contractId !== GAME_CONTRACT || ev.topic.length < 4) continue;
      const head = ev.topic[0];
      if ((head.t !== "symbol" && head.t !== "string") || head.v !== "attack_resolved_event") continue;
      const atk = ev.topic[2];
      if (atk.t !== "account" || encodeStellarAccount(atk.v) !== attacker) continue;
      if (ev.value.t !== "map") return null;
      const m = ev.value.v;
      const won = m.get("attacker_won");
      const method = m.get("method");
      const revenge = m.get("revenge_used");
      const stolen = amount(m.get("cash_stolen"));
      const jackpot = m.has("jackpot_payout") ? amount(m.get("jackpot_payout")) : "0";
      const power = m.get("attack_power");
      const al = units(m.get("attacker_losses"));
      const dl = units(m.get("defender_losses"));
      if (!won || won.t !== "bool" || !method || method.t !== "u32" || method.v > 2) return null;
      if (stolen === null || jackpot === null || !al || !dl) return null;
      if (!power || (power.t !== "u64" && power.t !== "u32")) return null;
      found.push({
        attacker_won: won.v,
        cash_stolen: stolen,
        jackpot_payout: jackpot,
        attack_power: power.v.toString(),
        method: method.v === 0 ? "hack" : method.v === 1 ? "invade" : "driveby",
        revenge_used: Boolean(revenge && revenge.t === "bool" && revenge.v),
        attacker_losses: al,
        defender_losses: dl,
      });
    }
  }
  return found.length === 1 ? found[0] : null;
}
