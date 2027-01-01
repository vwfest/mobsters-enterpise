import { decodeScVal, encodeStellarAccount, type Scv } from "./eventXdr.js";

/**
 * One row of the signed-in player's own on-chain activity (HQ "Recent Activity").
 * Built only from game-contract events that involve the viewer. No addresses leave the server.
 */
export interface ActivityRow {
  id: string;
  timestamp: number;
  kind: "info" | "success" | "danger" | "gold";
  title: string;
  detail: string;
}

const UNIT_NAMES = ["Hitmen", "Thugs", "Bodyguards"];
const UNIT_SINGULAR = ["Hitman", "Thug", "Bodyguard"];
const METHOD_NAMES = ["Hack", "Invade HQ", "Drive-by"];

function usdc(v: Scv | undefined): string {
  if (!v || v.t !== "i128") return "0.00";
  const neg = v.v < 0n;
  const a = neg ? -v.v : v.v;
  const whole = a / 10_000_000n;
  const cents = (a % 10_000_000n) / 100_000n;
  return (neg ? "-" : "") + whole.toString() + "." + cents.toString().padStart(2, "0");
}

function topicAddr(ev: Record<string, unknown>, i: number): string | null {
  const topic = ev.topic;
  if (!Array.isArray(topic) || typeof topic[i] !== "string") return null;
  const v = decodeScVal(topic[i] as string);
  return v && v.t === "account" ? encodeStellarAccount(v.v) : null;
}

function topicName(ev: Record<string, unknown>): string | null {
  const topic = ev.topic;
  if (!Array.isArray(topic) || typeof topic[0] !== "string") return null;
  const v = decodeScVal(topic[0] as string);
  return v && (v.t === "symbol" || v.t === "string") ? v.v : null;
}

function u32Of(v: Scv | undefined): number | null {
  return v && v.t === "u32" ? v.v : null;
}

/** Builds the viewer's own activity list from contract events, newest first. */
export function activityFromEvents(events: unknown, names: Map<string, string>, viewer: string): ActivityRow[] {
  if (!Array.isArray(events) || typeof viewer !== "string" || !viewer) return [];
  const name = (a: string | null) => (a && names.get(a)) || "Unknown syndicate";
  const out: ActivityRow[] = [];
  for (const raw of events.slice(0, 5000)) {
    if (!raw || typeof raw !== "object") continue;
    const ev = raw as Record<string, unknown>;
    const kindName = topicName(ev);
    if (!kindName || typeof ev.value !== "string") continue;
    const ts = typeof ev.ledgerClosedAt === "string" ? Math.floor(Date.parse(ev.ledgerClosedAt) / 1000) : 0;
    if (!Number.isFinite(ts) || ts <= 0) continue;
    const data = decodeScVal(ev.value);
    const m = data && data.t === "map" ? data.v : new Map<string, Scv>();
    const a2 = topicAddr(ev, 2);
    const a3 = topicAddr(ev, 3);
    let row: Omit<ActivityRow, "id" | "timestamp"> | null = null;
    switch (kindName) {
      case "attack_resolved_event": {
        const won = m.get("attacker_won");
        const wonB = Boolean(won && won.t === "bool" && won.v);
        const methodIdx = u32Of(m.get("method"));
        const method = methodIdx !== null && METHOD_NAMES[methodIdx] ? " (" + METHOD_NAMES[methodIdx] + ")" : "";
        const stolen = usdc(m.get("cash_stolen"));
        if (a2 === viewer) {
          row = wonB
            ? { kind: "success", title: "Raid Victory", detail: "You raided " + name(a3) + method + " and stole $" + stolen + " test USDC." }
            : { kind: "danger", title: "Raid Repelled", detail: "Your raid on " + name(a3) + method + " was repelled. Nothing was stolen." };
        } else if (a3 === viewer) {
          row = wonB
            ? { kind: "danger", title: "Vault Raided", detail: name(a2) + " raided you" + method + " and stole $" + stolen + " test USDC." }
            : { kind: "success", title: "Defense Held", detail: "You held off " + name(a2) + "'s raid" + method + "." };
        }
        break;
      }
      case "units_hired_event": {
        if (a2 !== viewer) break;
        const unit = u32Of(m.get("unit_type"));
        const amount = u32Of(m.get("amount"));
        if (unit === null || amount === null || !UNIT_NAMES[unit]) break;
        const label = amount === 1 ? UNIT_SINGULAR[unit] : UNIT_NAMES[unit];
        row = { kind: "info", title: "Crew Hired", detail: "Hired " + amount + " " + label + " for $" + usdc(m.get("usdc_spent")) + " test USDC." };
        break;
      }
      case "bounty_claimed_event": {
        if (a2 !== viewer) break;
        const reward = u32Of(m.get("reward"));
        const label = reward === 0 ? "+100 bonus turns" : reward === 1 ? "+15% Attack boost" : reward === 2 ? "+15% Defense boost" : "a perk";
        row = { kind: "gold", title: "Bounty Claimed", detail: "Claimed " + label + "." };
        break;
      }
      case "scout_attempted_event": {
        const ok = m.get("success");
        const success = Boolean(ok && ok.t === "bool" && ok.v);
        if (a2 === viewer) {
          row = success
            ? { kind: "success", title: "Scout Succeeded", detail: "You scouted " + name(a3) + "." }
            : { kind: "danger", title: "Scout Caught", detail: "Your scout on " + name(a3) + " was caught. The $" + usdc(m.get("fee_usdc")) + " fee went to the target." };
        } else if (a3 === viewer) {
          row = { kind: "info", title: "Scouted", detail: name(a2) + " scouted your syndicate." };
        }
        break;
      }
      case "cash_deposited_event":
        if (a2 === viewer) row = { kind: "info", title: "Deposit", detail: "Deposited $" + usdc(m.get("amount")) + " test USDC into your vault." };
        break;
      case "cash_withdrawn_event":
        if (a2 === viewer) row = { kind: "info", title: "Withdrawal", detail: "Withdrew $" + usdc(m.get("amount")) + " test USDC from your vault." };
        break;
      case "cash_locked_event":
        if (a2 === viewer) row = { kind: "info", title: "Vault Locked", detail: "Locked $" + usdc(m.get("amount")) + " test USDC in your vault." };
        break;
      case "enterprise_created_event":
        if (a2 === viewer) row = { kind: "gold", title: "Syndicate Created", detail: "Your syndicate went live on Testnet with $" + usdc(m.get("initial_deposit")) + " test USDC." };
        break;
      case "protection_forfeited_event":
        if (a2 === viewer) row = { kind: "info", title: "Protection Ended", detail: "Your protection shield ended because you attacked." };
        break;
      case "revenge_granted_event":
        if (a2 === viewer) {
          const atk = m.get("attacker");
          const who = atk && atk.t === "account" ? encodeStellarAccount(atk.v) : null;
          row = { kind: "gold", title: "Revenge Available", detail: "You can take revenge on " + name(who) + " for 12 hours." };
        }
        break;
      default:
        break;
    }
    if (!row) continue;
    const id = typeof ev.id === "string" && ev.id.length < 80 ? ev.id : "activity-" + ts + "-" + out.length;
    out.push({ id, timestamp: ts, ...row });
  }
  return out.sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1)).slice(0, 30);
}
