/** Client for the server-held Testnet account (Google-only players). Testnet only. */
import { isJudgesPath } from "./judgesDemo";

export const CUSTODIAL_LABEL = "Beta · Testnet account held by the game · no real value";

/** Mainnet is always self-custody: custodial play is hard-wired to Testnet. */
export const CUSTODIAL_NETWORK = "TESTNET" as const;

export interface AttackOutcome {
  attackerWon: boolean;
  cashStolen: bigint;
  jackpotPayout: bigint;
  revengeUsed: boolean;
  attackerLosses: { hitmen: number; thugs: number; bodyguards: number };
}

/** Validates the server's on-chain raid outcome. Anything malformed is ignored (generic confirmation). */
export function parseAttackOutcome(v: unknown): AttackOutcome | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const a = v as Record<string, unknown>;
  if (typeof a.attacker_won !== "boolean") return undefined;
  const amt = (x: unknown) => (typeof x === "string" && /^[0-9]{1,39}$/.test(x) ? BigInt(x) : null);
  const stolen = amt(a.cash_stolen);
  const jackpot = amt(a.jackpot_payout);
  if (stolen === null || jackpot === null) return undefined;
  const losses = a.attacker_losses && typeof a.attacker_losses === "object" ? (a.attacker_losses as Record<string, unknown>) : {};
  const unit = (x: unknown) => (typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : 0);
  return {
    attackerWon: a.attacker_won,
    cashStolen: stolen,
    jackpotPayout: jackpot,
    revengeUsed: a.revenge_used === true,
    attackerLosses: { hitmen: unit(losses.hitmen), thugs: unit(losses.thugs), bodyguards: unit(losses.bodyguards) },
  };
}

export interface CustodialResult {
  ok: boolean;
  scout?: { success: boolean; defensePower?: number; cash?: string };
  attack?: AttackOutcome;
  pending?: boolean;
  txHash?: string;
  error?: string;
}

function idemKey(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return "c" + s;
}

export async function fetchCustodialStatus(): Promise<{ available: boolean; funded: boolean; hasEnterprise: boolean | null; usdcBalance: string | null }> {
  if (isJudgesPath()) return { available: false, funded: false, hasEnterprise: null, usdcBalance: null };
  try {
    const r = await fetch("/api/custodial", { credentials: "same-origin" });
    if (!r.ok) return { available: false, funded: false, hasEnterprise: null, usdcBalance: null };
    const d = (await r.json()) as Record<string, unknown>;
    return { available: d.available === true, funded: d.funded === true, hasEnterprise: typeof d.has_enterprise === "boolean" ? d.has_enterprise : null, usdcBalance: typeof d.usdc_balance === "string" ? d.usdc_balance : null };
  } catch {
    return { available: false, funded: false, hasEnterprise: null, usdcBalance: null };
  }
}

const pendingActions = new Set<string>();
let actionTail: Promise<void> = Promise.resolve();
let activeActions = 0;

export async function custodialAction(action: string, params: Record<string, unknown>): Promise<CustodialResult> {
  if (isJudgesPath()) return { ok: false, error: "Not available here." };
  const key = action + ":" + JSON.stringify(params);
  if (pendingActions.has(key)) return { ok: false, error: "This action is already being sent. Please wait." };
  pendingActions.add(key);

  const send = async (): Promise<CustodialResult> => {
    if (isJudgesPath()) return { ok: false, error: "Not available here." };
    try {
      const r = await fetch("/api/custodial", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, params, network: CUSTODIAL_NETWORK, idempotency_key: idemKey() }),
      });
      const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok) {
        if (typeof d.error === "string") return { ok: false, error: d.error };
        return { ok: false, error: r.status === 429 ? "Too many actions. Please wait a few seconds and try again." : "Testnet action failed." };
      }
      const s = d.scout as Record<string, unknown> | null | undefined;
      const scout = s && typeof s === "object" && typeof s.success === "boolean"
        ? { success: s.success, ...(typeof s.defensePower === "number" ? { defensePower: s.defensePower } : {}), ...(typeof s.cash === "string" && /^[0-9]{1,39}$/.test(s.cash) ? { cash: s.cash } : {}) }
        : undefined;
      const attack = parseAttackOutcome(d.attack);
      return { ok: true, txHash: typeof d.tx_hash === "string" ? d.tx_hash : undefined, ...(scout ? { scout } : {}), ...(attack ? { attack } : {}), ...(d.status === "pending" ? { pending: true } : {}) };
    } catch {
      return { ok: false, error: "Network error." };
    }
  };

  activeActions++;
  // Preserve Testnet account sequence order when different buttons are clicked.
  const previous = activeActions > 1 ? actionTail : null;
  const result = previous ? previous.then(send) : send();
  actionTail = result.then(() => {}, () => {});
  try {
    return await result;
  } finally {
    pendingActions.delete(key);
    activeActions--;
  }
}

export const UNIT_TO_CHAIN: Record<string, string> = { hitman: "Hitman", thug: "Thug", bodyguard: "Bodyguard" };
export const METHOD_TO_CHAIN: Record<string, string> = { hack: "Hack", invade_hq: "InvadeHq", drive_by: "DriveBy" };
export const REWARD_TO_CHAIN: Record<string, string> = { bonus_turns: "BonusTurns", attack_boost: "AttackBoost", defense_boost: "DefenseBoost" };
