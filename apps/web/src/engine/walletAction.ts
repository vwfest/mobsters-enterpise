/** Live Freighter raids and scouts. The server builds and checks every transaction. Testnet only. */
import { isJudgesPath } from "./judgesDemo";
import { parseAttackOutcome, type CustodialResult } from "./custodialClient";

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

interface FreighterTxApi {
  signTransaction?: (
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string },
  ) => Promise<string | { signedTxXdr?: unknown; signerAddress?: string; error?: unknown }>;
  getNetwork?: () => Promise<string | { network?: string; networkPassphrase?: string }>;
}

function api(): FreighterTxApi | undefined {
  return typeof window === "undefined" ? undefined : (window as unknown as { freighterApi?: FreighterTxApi }).freighterApi;
}

export function freighterCanSignTransactions(): boolean {
  return typeof api()?.signTransaction === "function";
}

async function freighterOnTestnet(): Promise<boolean> {
  const a = api();
  if (!a?.getNetwork) return true;
  try {
    const n = await a.getNetwork();
    if (typeof n === "string") return n.toUpperCase() === "TESTNET";
    if (n && typeof n === "object") {
      if (typeof n.networkPassphrase === "string") return n.networkPassphrase === TESTNET_PASSPHRASE;
      if (typeof n.network === "string") return n.network.toUpperCase() === "TESTNET";
    }
    return true;
  } catch {
    return true;
  }
}

/** Asks Freighter to sign the server-prepared envelope. Returns the signed XDR or an error. */
export async function signWithFreighter(
  xdr: string,
  address: string,
): Promise<{ signed?: string; error?: string }> {
  const a = api();
  if (!a?.signTransaction) return { error: "Freighter with transaction signing is required for live raids and scouts." };
  if (!(await freighterOnTestnet())) return { error: "Switch Freighter to Stellar Testnet and try again." };
  try {
    const res = await a.signTransaction(xdr, { networkPassphrase: TESTNET_PASSPHRASE, address });
    if (typeof res === "string") return res ? { signed: res } : { error: "Freighter did not return a signed transaction." };
    if (res && typeof res === "object") {
      if (res.error) return { error: "Freighter did not sign the transaction." };
      if (res.signerAddress && res.signerAddress !== address) return { error: "Freighter signed with a different account." };
      if (typeof res.signedTxXdr === "string" && res.signedTxXdr) return { signed: res.signedTxXdr };
    }
    return { error: "Freighter did not return a signed transaction." };
  } catch {
    return { error: "Freighter signing was cancelled." };
  }
}

async function post(body: Record<string, unknown>): Promise<{ status: number; data: Record<string, unknown> }> {
  const r = await fetch("/api/wallet-action", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: r.status, data };
}

function failure(status: number, data: Record<string, unknown>): CustodialResult {
  if (typeof data.error === "string") return { ok: false, error: data.error, ...(typeof data.tx_hash === "string" ? { txHash: data.tx_hash } : {}) };
  return { ok: false, error: status === 429 ? "Too many actions. Please wait a few seconds and try again." : "Testnet action failed." };
}

let busy = false;

export async function walletAction(
  action: "attack" | "scout_enterprise",
  params: Record<string, unknown>,
  address: string,
  signer: (xdr: string, address: string) => Promise<{ signed?: string; error?: string }> = signWithFreighter,
): Promise<CustodialResult> {
  if (isJudgesPath()) return { ok: false, error: "Not available here." };
  if (busy) return { ok: false, error: "This action is already being sent. Please wait." };
  busy = true;
  try {
    const prep = await post({ step: "prepare", action, params });
    if (prep.status !== 200) return failure(prep.status, prep.data);
    const xdr = prep.data.xdr;
    const approval = prep.data.approval;
    if (typeof xdr !== "string" || typeof approval !== "string" || prep.data.network_passphrase !== TESTNET_PASSPHRASE) {
      return { ok: false, error: "Could not prepare this action." };
    }
    const signed = await signer(xdr, address);
    if (!signed.signed) return { ok: false, error: signed.error ?? "Freighter did not sign the transaction." };
    const sub = await post({ step: "submit", action, prepared_xdr: xdr, approval, signed_xdr: signed.signed });
    if (sub.status !== 200) return failure(sub.status, sub.data);
    const s = sub.data.scout as Record<string, unknown> | null | undefined;
    const scout = s && typeof s === "object" && typeof s.success === "boolean"
      ? { success: s.success, ...(typeof s.defensePower === "number" ? { defensePower: s.defensePower } : {}), ...(typeof s.cash === "string" && /^[0-9]{1,39}$/.test(s.cash) ? { cash: s.cash } : {}) }
      : undefined;
    const attack = parseAttackOutcome(sub.data.attack);
    return {
      ok: true,
      txHash: typeof sub.data.tx_hash === "string" ? sub.data.tx_hash : undefined,
      ...(scout ? { scout } : {}),
      ...(attack ? { attack } : {}),
      ...(sub.data.status === "pending" ? { pending: true } : {}),
    };
  } catch {
    return { ok: false, error: "Network error." };
  } finally {
    busy = false;
  }
}
