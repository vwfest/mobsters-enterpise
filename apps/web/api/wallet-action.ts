/**
 * /api/wallet-action — live Freighter raids and scouts for a verified wallet session.
 *   POST { step: "prepare", action: "attack" | "scout_enterprise", params }
 *     -> { xdr, approval, network_passphrase, action }
 *     The server resolves the opaque rival id, builds the unsigned transaction for the
 *     session wallet, simulates it, and approves exactly that envelope with an HMAC.
 *   POST { step: "submit", action, signed_xdr, prepared_xdr, approval }
 *     -> { tx_hash, status, scout? }
 *     Submits only if the signed envelope is the approved envelope, sourced by the session
 *     wallet, with one valid signature by that wallet.
 * The client never chooses the source account, and addresses are never returned.
 */
import {
  applySecurityHeaders,
  parseJsonBody,
  sendJson,
  type ApiRequest,
  type ApiResponse,
  type HandlerDeps,
} from "./_lib/supabase.js";
import { deriveKey, isCrossSiteWrite, readAuthEnv, readSession, toB64Url, type AuthEnv } from "./_lib/auth.js";
import { createActionLimiter } from "./_lib/custodialLimits.js";
import { contractErrorText } from "./_lib/contractErrors.js";
import { attackOutcomeFromTx } from "./_lib/attackOutcome.js";
import { decodeScoutResult, readPublicRivals } from "./_lib/hireState.js";
import { RIVAL_ID_RE, resolveRival, rivalKey } from "./_lib/rivalTargets.js";
import {
  BASE_FEE, buildInvokeTransaction, TESTNET_PASSPHRASE, TX_TIMEOUT_SEC, validateAction,
} from "./_lib/txGuard.js";
import { checkPreparedEnvelope, checkSignedEnvelope, WALLET_ACTIONS } from "./_lib/walletTx.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const MAX_BODY_BYTES = 48_000;
const limiter = createActionLimiter();

export interface WalletActionDeps extends Omit<HandlerDeps, "env"> {
  env?: () => AuthEnv;
  sleep?: (ms: number) => Promise<void>;
}

async function rpc(fetchImpl: typeof fetch, method: string, params: unknown): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetchImpl(RPC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: Record<string, unknown> };
    return data.result ?? null;
  } catch {
    return null;
  }
}

async function accountSequence(fetchImpl: typeof fetch, pub: string): Promise<bigint | null> {
  try {
    const res = await fetchImpl(HORIZON_URL + "/accounts/" + pub, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const d = (await res.json()) as { sequence?: unknown };
    return typeof d.sequence === "string" && /^[0-9]{1,20}$/.test(d.sequence) ? BigInt(d.sequence) : null;
  } catch {
    return null;
  }
}

async function approvalFor(env: AuthEnv, wallet: string, action: string, prepared: string): Promise<string | null> {
  const keyBytes = await deriveKey(env, "wallet-action-v1");
  if (!keyBytes) return null;
  const key = await crypto.subtle.importKey("raw", keyBytes as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(wallet + "\n" + action + "\n" + prepared));
  return toB64Url(new Uint8Array(mac));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const STALE = "That rival is no longer available. Refresh the Rivals list and choose again.";

export function createWalletActionHandler(deps: WalletActionDeps = {}) {
  const fetchImpl = (deps.fetchImpl ?? fetch) as typeof fetch;
  const getEnv = deps.env ?? readAuthEnv;
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const actionLimiter = deps.rateLimiter ? createActionLimiter() : limiter;

  return async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
    applySecurityHeaders(req, res);
    if ((req.method ?? "GET").toUpperCase() !== "POST") {
      res.setHeader("Allow", "POST");
      return sendJson(res, 405, { error: "Method not allowed." });
    }
    if (isCrossSiteWrite(req)) return sendJson(res, 403, { error: "Cross-site request blocked." });
    const env = getEnv();
    const session = await readSession(req, env, now());
    if (!session) return sendJson(res, 401, { error: "Verify your wallet with Freighter first." });
    const wallet = session.w;
    const parsed = parseJsonBody(req.body, MAX_BODY_BYTES);
    if (!parsed.ok) return sendJson(res, parsed.status, { error: parsed.error });
    const body = parsed.data as Record<string, unknown>;
    const action = body.action;
    if (typeof action !== "string" || !(WALLET_ACTIONS as readonly string[]).includes(action)) {
      return sendJson(res, 400, { error: "Action not allowed." });
    }

    if (body.step === "prepare") {
      const rate = actionLimiter.take("wallet:" + wallet, now());
      if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSec));
        return sendJson(res, 429, { error: "Too many actions. Please wait " + rate.retryAfterSec + (rate.retryAfterSec === 1 ? " second" : " seconds") + " and try again." });
      }
      const paramsIn = body.params && typeof body.params === "object" && !Array.isArray(body.params) ? body.params as Record<string, unknown> : null;
      const field = action === "attack" ? "defender" : "target";
      const idField = field + "_id";
      if (!paramsIn) return sendJson(res, 400, { error: "Choose a rival from the Rivals list." });
      const conflicting = ["defender", "target", "defender_username", "target_username", "defender_id", "target_id", "address", "owner", "source"]
        .filter((k) => k !== idField && k in paramsIn);
      if (conflicting.length || !(idField in paramsIn)) return sendJson(res, 400, { error: "Choose a rival from the Rivals list. If the list looks old, refresh the page." });
      if ("source" in body || "source_account" in body) return sendJson(res, 400, { error: "The source account is always your signed-in wallet." });
      const id = paramsIn[idField];
      if (typeof id !== "string" || !RIVAL_ID_RE.test(id)) return sendJson(res, 404, { error: STALE });
      try {
        const key = await rivalKey(env as unknown as Parameters<typeof rivalKey>[0]);
        if (!key) return sendJson(res, 502, { error: "Target lookup unavailable." });
        const sequence = await accountSequence(fetchImpl, wallet);
        if (sequence === null) return sendJson(res, 502, { error: "Testnet is unavailable." });
        const listed = await readPublicRivals(fetchImpl, (_f, m, p) => rpc(fetchImpl, m, p), wallet, sequence, now(), key);
        if (!listed) return sendJson(res, 502, { error: "Target lookup unavailable." });
        const resolved = await resolveRival(id, wallet, key, listed.roundId, listed.owners, action as "attack" | "scout_enterprise");
        if (!resolved.ok) return sendJson(res, resolved.status, { error: resolved.error });
        const { [idField]: _drop, ...rest } = paramsIn;
        void _drop;
        const v = validateAction(wallet, { action, params: { ...rest, [field]: resolved.address } });
        if (!v.ok) return sendJson(res, 400, { error: v.error });
        const nowSec = Math.floor(now() / 1000);
        const base = { sourcePublicKey: wallet, sequence, action: v.action, networkPassphrase: TESTNET_PASSPHRASE, nowSec, maxTimeSec: nowSec + TX_TIMEOUT_SEC };
        const sim = await rpc(fetchImpl, "simulateTransaction", { transaction: buildInvokeTransaction(base) });
        if (!sim || typeof sim.error === "string" || typeof sim.transactionData !== "string") {
          return sendJson(res, 422, { error: contractErrorText(sim && typeof sim.error === "string" ? sim.error : "", sim?.events, action) });
        }
        const results = Array.isArray(sim.results) ? sim.results as Record<string, unknown>[] : [];
        const auth = Array.isArray(results[0]?.auth) ? (results[0].auth as unknown[]).filter((a): a is string => typeof a === "string") : [];
        const minFee = typeof sim.minResourceFee === "string" && /^[0-9]{1,12}$/.test(sim.minResourceFee) ? Number(sim.minResourceFee) : 0;
        const xdr = buildInvokeTransaction({ ...base, sorobanDataB64: sim.transactionData, authB64: auth, fee: BASE_FEE + minFee });
        if (!checkPreparedEnvelope(xdr, wallet, action)) return sendJson(res, 500, { error: "Transaction failed the safety check." });
        const approval = await approvalFor(env, wallet, action, xdr);
        if (!approval) return sendJson(res, 503, { error: "Wallet actions are not configured." });
        return sendJson(res, 200, { xdr, approval, network_passphrase: TESTNET_PASSPHRASE, action });
      } catch {
        return sendJson(res, 502, { error: "Could not prepare this action." });
      }
    }

    if (body.step === "submit") {
      const submitRate = actionLimiter.take("wallet-submit:" + wallet, now());
      if (!submitRate.allowed) {
        res.setHeader("Retry-After", String(submitRate.retryAfterSec));
        return sendJson(res, 429, { error: "Too many actions. Please wait " + submitRate.retryAfterSec + (submitRate.retryAfterSec === 1 ? " second" : " seconds") + " and try again." });
      }
      const prepared = body.prepared_xdr;
      const approval = body.approval;
      if (typeof prepared !== "string" || typeof approval !== "string" || approval.length > 100) {
        return sendJson(res, 400, { error: "This action expired or was not prepared. Try again." });
      }
      const expected = await approvalFor(env, wallet, action, prepared);
      if (!expected) return sendJson(res, 503, { error: "Wallet actions are not configured." });
      if (!safeEqual(expected, approval)) return sendJson(res, 403, { error: "This action was not prepared for your wallet. Nothing was submitted." });
      const check = await checkSignedEnvelope(body.signed_xdr, prepared, wallet, action);
      if (!check.ok) return sendJson(res, 400, { error: check.error });
      const header = checkPreparedEnvelope(prepared, wallet, action);
      if (header?.maxTime !== null && header?.maxTime !== undefined && BigInt(Math.floor(now() / 1000)) > header.maxTime) {
        return sendJson(res, 400, { error: "This action expired before it was signed. Try again." });
      }
      const sent = await rpc(fetchImpl, "sendTransaction", { transaction: body.signed_xdr });
      if (!sent) return sendJson(res, 502, { error: "Testnet did not respond. Check the attack feed before trying again." });
      if (sent.status === "ERROR") {
        const diag = typeof sent.errorResultXdr === "string" ? sent.errorResultXdr : "";
        void diag;
        return sendJson(res, 422, { error: "Testnet did not accept the transaction." });
      }
      if (sent.status === "TRY_AGAIN_LATER" || typeof sent.hash !== "string") {
        return sendJson(res, 503, { error: "Testnet is busy. Check the attack feed before trying again." });
      }
      const txHash = sent.hash;
      let status = "pending";
      let scout: ReturnType<typeof decodeScoutResult> = null;
      let attackResult: ReturnType<typeof attackOutcomeFromTx> = null;
      for (let i = 0; i < 12; i++) {
        await sleep(1000);
        const g = await rpc(fetchImpl, "getTransaction", { hash: txHash });
        if (g && typeof g.status === "string" && g.status !== "NOT_FOUND") {
          status = g.status;
          if (action === "scout_enterprise" && status === "SUCCESS") scout = decodeScoutResult(g.returnValue);
          if (action === "attack" && status === "SUCCESS") attackResult = attackOutcomeFromTx(g, wallet);
          if (status === "FAILED") {
            return sendJson(res, 422, { error: contractErrorText(typeof g.resultXdr === "string" ? "" : "", g.diagnosticEventsXdr, action), tx_hash: txHash });
          }
          break;
        }
      }
      return sendJson(res, 200, { tx_hash: txHash, status: status === "SUCCESS" ? "success" : "pending", action, ...(scout ? { scout } : {}), ...(attackResult ? { attack: attackResult } : {}) });
    }

    return sendJson(res, 400, { error: "Unknown step." });
  };
}

export default createWalletActionHandler();
