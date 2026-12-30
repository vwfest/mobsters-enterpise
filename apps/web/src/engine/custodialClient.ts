/** Client for the server-held Testnet account (Google-only players). Testnet only. */
import { isJudgesPath } from "./judgesDemo";

export const CUSTODIAL_LABEL = "Beta · Testnet account held by the game · no real value";

/** Mainnet is always self-custody: custodial play is hard-wired to Testnet. */
export const CUSTODIAL_NETWORK = "TESTNET" as const;

export interface CustodialResult {
  ok: boolean;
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

let custodialInFlight = false;

export async function custodialAction(action: string, params: Record<string, unknown>): Promise<CustodialResult> {
  if (!isJudgesPath()) {
    if (custodialInFlight) return { ok: false, error: "Another action is still being sent. Please wait." };
  }
  if (isJudgesPath()) return { ok: false, error: "Not available here." };
  custodialInFlight = true;
  try {
    const r = await fetch("/api/custodial", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, params, network: CUSTODIAL_NETWORK, idempotency_key: idemKey() }),
    });
    const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) return { ok: false, error: typeof d.error === "string" ? d.error : "Testnet action failed." };
    return { ok: true, txHash: typeof d.tx_hash === "string" ? d.tx_hash : undefined };
  } catch {
    return { ok: false, error: "Network error." };
  } finally {
    custodialInFlight = false;
  }
}

export const UNIT_TO_CHAIN: Record<string, string> = { hitman: "Hitman", thug: "Thug", bodyguard: "Bodyguard" };
export const METHOD_TO_CHAIN: Record<string, string> = { hack: "Hack", invade_hq: "InvadeHq", drive_by: "DriveBy" };
export const REWARD_TO_CHAIN: Record<string, string> = { bonus_turns: "BonusTurns", attack_boost: "AttackBoost", defense_boost: "DefenseBoost" };
