/**
 * /api/custodial — Step 3 slice 3. Performs allowlisted game actions on Stellar TESTNET for the
 * server-held account of the signed-in Google player.
 *   GET  -> { available, funded }
 *   POST { action, params, idempotency_key } -> simulate, sign, submit; returns { tx_hash, status }
 *
 * Security:
 * - Requires a valid Google session cookie (issued only after full Supabase JWT verification).
 * - The server builds the transaction from validated parameters; client XDR is rejected.
 * - Testnet passphrase is hard-coded; the built envelope is re-inspected before signing.
 * - The decrypted seed lives only in memory for the duration of the request.
 * - Per-player rate limits (per serverless instance), idempotency keys, amount bounds, and the $1,000 per-round
 *   deposit cap enforced server-side for deposit_cash and create_enterprise.
 * - Never returns or logs the secret or the custodial address.
 */
import {
  applySecurityHeaders,
  createRateLimiter,
  getClientIp,
  getSupabaseConfig,
  parseJsonBody,
  sendJson,
  type ApiRequest,
  type ApiResponse,
  type HandlerDeps,
} from "./_lib/supabase.js";
import { decodeStellarPublicKey, isCrossSiteWrite, sha256Hex } from "./_lib/auth.js";
import { readGoogleSession } from "./_lib/googleJwt.js";
import { sbInsert, sbPatchReturning, sbSelect } from "./_lib/store.js";
import { custodyConfigured, decryptSeed, importSeedForSigning, loadCustodial, readCustodyEnv, type CustodyEnv } from "./_lib/custody.js";
import {
  BASE_FEE,
  decodeAccountId,
  GAME_CONTRACT,
  LEGACY_V1_CONTRACT,
  TESTNET_PASSPHRASE,
  b64ToBytes,
  buildInvokeTransaction,
  bytesToB64,
  inspectEnvelopeForSigning,
  transactionSignatureBase,
  validateAction,
} from "./_lib/txGuard.js";
import { TEST_USDC_ISSUER } from "./_lib/starterPack.js";
import { parseDepositEvent, parseRoundIdFromConfigEvent } from "./_lib/eventXdr.js";
import { attackOutcomeFromTx } from "./_lib/attackOutcome.js";
import { fetchContractEvents } from "./_lib/contractEvents.js";
import { contractErrorText } from "./_lib/contractErrors.js";
import { decodeHireMap, decodeScoutResult, readHireState, readPublicRivals } from "./_lib/hireState.js";
import { RIVAL_ID_RE, resolveRival, rivalKey } from "./_lib/rivalTargets.js";
import { createActionLimiter, type ActionLimiter } from "./_lib/custodialLimits.js";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const CAP_STROOPS = 10_000_000_000n;
const ANON_IP_LIMIT_PER_MIN = 60;
const READ_LIMIT_PER_MIN = 300;
// Outer ceiling for malformed, replayed, or rejected requests; accepted actions are limited separately.
const REQUEST_LIMIT_PER_MIN = 300;
const IDEM_RE = /^[A-Za-z0-9_-]{8,64}$/;

export interface CustodialDeps extends Omit<HandlerDeps, "env"> {
  env?: () => CustodyEnv & { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string; ME_SESSION_SECRET?: string };
  sleep?: (ms: number) => Promise<void>;
  actionLimiter?: ActionLimiter;
}

const userLimiterDefault = createRateLimiter();
const ipLimiterDefault = createRateLimiter();
const actionLimiterDefault = createActionLimiter();

type Cfg = { url: string; serviceKey: string };

async function sbRpc(fetchImpl: typeof fetch, cfg: Cfg, fn: string, args: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await fetchImpl(cfg.url + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: { apikey: cfg.serviceKey, Authorization: "Bearer " + cfg.serviceKey, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!res.ok) return null;
    const d = (await res.json()) as unknown;
    return typeof d === "string" ? d : null;
  } catch {
    return null;
  }
}

function hex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

export const LEASE_MS = 2 * 60_000;
export const TX_VALID_SEC = 120;
const EXPIRY_GRACE_MS = 30_000;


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

/** Current round and deposits by this account in that round, from contract events. Null if unavailable. */
async function chainDeposits(fetchImpl: typeof fetch, owner: string): Promise<{ roundId: number; total: bigint } | null> {
  const events = await fetchContractEvents((method, params) => rpc(fetchImpl, method, params), GAME_CONTRACT);
  if (!events) return null;
  let roundId = 1;
  const deposits: { owner: string; roundId: number; amountStroops: bigint }[] = [];
  for (const e of events) {
    const rid = parseRoundIdFromConfigEvent(e);
    if (rid !== null && rid > roundId) roundId = rid;
    const d = parseDepositEvent(e);
    if (d) {
      deposits.push(d);
      if (d.roundId > roundId) roundId = d.roundId;
    }
  }
  let total = 0n;
  for (const d of deposits) if (d.owner === owner && d.roundId === roundId) total += d.amountStroops;
  return { roundId, total };
}


/** Resolve older deposit reservations left by failed simulations or lost transaction responses. */
async function reconcileReservations(
  fetchImpl: typeof fetch, config: Cfg, sub: string, wallet: string, roundId: number, currentIdem: string, nowMs: number
): Promise<void> {
  const held = await sbSelect(fetchImpl, config, "me_deposit_reservations",
    "select=idempotency_key,created_at&wallet_address=eq." + encodeURIComponent(wallet) +
    "&google_user_id=eq." + encodeURIComponent(sub) + "&round_id=eq." + roundId +
    "&state=eq.reserved&order=created_at.asc&limit=30") as Record<string, unknown>[];
  const stale = held.filter((r) => typeof r.idempotency_key === "string" && IDEM_RE.test(r.idempotency_key) &&
    r.idempotency_key !== currentIdem && typeof r.created_at === "string" &&
    nowMs - Date.parse(r.created_at) >= LEASE_MS);
  if (!stale.length) return;
  // Idempotency keys are restricted to [A-Za-z0-9_-], so this list needs no quoting.
  const keys = stale.map((r) => String(r.idempotency_key));
  const actions = await sbSelect(fetchImpl, config, "me_custodial_actions",
    "select=idempotency_key,status,tx_hash,updated_at,valid_until&google_user_id=eq." + encodeURIComponent(sub) +
    "&idempotency_key=in.(" + keys.join(",") + ")") as Record<string, unknown>[];
  for (const a of actions) {
    const key = String(a.idempotency_key);
    const updated = typeof a.updated_at === "string" ? Date.parse(a.updated_at) : NaN;
    if (!Number.isFinite(updated) || nowMs - updated < LEASE_MS) continue;
    let confirmed: boolean | null = null;
    const hash = typeof a.tx_hash === "string" && /^[0-9a-f]{64}$/.test(a.tx_hash) ? a.tx_hash : null;
    if (a.status === "failed" && !hash) {
      confirmed = false;
    } else if (hash) {
      const tx = await rpc(fetchImpl, "getTransaction", { hash });
      if (tx?.status === "SUCCESS") confirmed = true;
      else if (tx?.status === "FAILED") confirmed = false;
      else if (tx?.status === "NOT_FOUND") {
        const until = typeof a.valid_until === "string" ? Date.parse(a.valid_until) : NaN;
        if (Number.isFinite(until) && nowMs >= until + EXPIRY_GRACE_MS) {
          // Check Horizon as well before releasing an expired transaction.
          try {
            const h = await fetchImpl(HORIZON_URL + "/transactions/" + hash, { headers: { Accept: "application/json" } });
            if (h.ok) {
              const d = await h.json() as { successful?: boolean };
              if (typeof d.successful === "boolean") confirmed = d.successful;
            } else if (h.status === 404) {
              // Only release if RPC retention still covers the transaction's validity window.
              const health = await rpc(fetchImpl, "getHealth", {});
              const oldest = health?.oldestLedger;
              if (typeof oldest === "number") {
                const lr = await fetchImpl(HORIZON_URL + "/ledgers/" + oldest, { headers: { Accept: "application/json" } });
                if (lr.ok) {
                  const ledger = await lr.json() as { closed_at?: string };
                  const closed = typeof ledger.closed_at === "string" ? Date.parse(ledger.closed_at) : NaN;
                  if (Number.isFinite(closed) && closed < until) confirmed = false;
                }
              }
            }
          } catch {
            // Unknown outcome: keep the reservation.
          }
        }
      }
    }
    if (confirmed === null) continue;
    // Claim the stale action first so a concurrent retry cannot lose its new reservation.
    if (a.status === "pending") {
      const claimed = await sbPatchReturning(fetchImpl, config, "me_custodial_actions",
        "google_user_id=eq." + encodeURIComponent(sub) + "&idempotency_key=eq." + encodeURIComponent(key) +
        "&status=eq.pending&updated_at=eq." + encodeURIComponent(String(a.updated_at)),
        { status: confirmed ? "submitted" : "failed", updated_at: new Date(nowMs).toISOString() });
      if (claimed.length !== 1) continue;
    }
    const result = await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: key, p_confirmed: confirmed });
    if (result === null) throw new Error("could not reconcile deposit reservation");
  }
}

function canonical(action: string, params: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) o[k] = sort((v as Record<string, unknown>)[k]);
      return o;
    }
    return typeof v === "number" ? String(v) : v;
  };
  return JSON.stringify({ action, params: sort(params ?? {}) });
}

function attachSignature(unsignedEnvelopeB64: string, publicKeyRaw: Uint8Array, sig: Uint8Array): string | null {
  const env = b64ToBytes(unsignedEnvelopeB64);
  if (!env || env.length < 8 || sig.length !== 64) return null;
  const body = env.subarray(0, env.length - 4); // drop empty signature list
  const out = new Uint8Array(body.length + 4 + 4 + 4 + 64);
  out.set(body, 0);
  let o = body.length;
  const put = (v: number) => { out[o++] = (v >>> 24) & 0xff; out[o++] = (v >>> 16) & 0xff; out[o++] = (v >>> 8) & 0xff; out[o++] = v & 0xff; };
  put(1); // one signature
  out.set(publicKeyRaw.subarray(28, 32), o); // hint = last 4 bytes of public key
  o += 4;
  put(64);
  out.set(sig, o);
  return bytesToB64(out);
}


export { CONTRACT_ERROR_TABLE, contractErrorText } from "./_lib/contractErrors.js";

export function createCustodialHandler(deps: CustodialDeps = {}) {
  const getEnv = deps.env ?? (() => ({ ...readCustodyEnv(), ...(readProcEnv()) }));
  const fetchImpl = (deps.fetchImpl ?? globalThis.fetch.bind(globalThis)) as typeof fetch;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const userLimiter = deps.rateLimiter ?? userLimiterDefault;
  const ipLimiter = ipLimiterDefault;
  // Injected limiters preserve per-test isolation; production uses the shared token bucket.
  const actionLimiter: ActionLimiter = deps.actionLimiter ?? (deps.rateLimiter ? createActionLimiter() : actionLimiterDefault);

  return async function custodialHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
    applySecurityHeaders(req, res);
    res.setHeader("Cache-Control", "no-store");
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") return sendJson(res, 204, {});
    if (method !== "GET" && method !== "POST") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      return sendJson(res, 405, { error: "Method not allowed." });
    }
    const env = getEnv();
    const config = getSupabaseConfig(env as Record<string, string | undefined>);
    const sub = await readGoogleSession(req, env as Record<string, string | undefined>, now());
    if (!sub) {
      // Only anonymous requests are limited by IP.
      const anon = ipLimiter.check("custodial-anon:" + getClientIp(req), ANON_IP_LIMIT_PER_MIN, 60_000, now());
      if (!anon.allowed) {
        res.setHeader("Retry-After", String(anon.retryAfterSec));
        return sendJson(res, 429, { error: "Too many requests. Please wait " + anon.retryAfterSec + " seconds and try again." });
      }
      return sendJson(res, 401, { error: "Sign in with Google first." });
    }
    // Status reads never consume the player's game-action allowance.
    const requestRate = method === "GET"
      ? userLimiter.check("custodial-read:" + sub, READ_LIMIT_PER_MIN, 60_000, now())
      : userLimiter.check("custodial-requests:" + sub, REQUEST_LIMIT_PER_MIN, 60_000, now());
    if (!requestRate.allowed) {
      res.setHeader("Retry-After", String(requestRate.retryAfterSec));
      return sendJson(res, 429, { error: (method === "GET" ? "Too many requests. " : "Too many actions. ") + "Please wait " + requestRate.retryAfterSec + (requestRate.retryAfterSec === 1 ? " second" : " seconds") + " and try again.", retry_after: requestRate.retryAfterSec });
    }
    if (!config || !custodyConfigured(env)) return sendJson(res, 503, { error: "Testnet accounts are not set up yet." });

    let row;
    try {
      row = await loadCustodial(fetchImpl, config, sub);
    } catch {
      return sendJson(res, 502, { error: "Account service unavailable." });
    }

    if (method === "GET") {
      const queryLegacyV1 = req.query?.legacy_v1 ?? (req.url ? new URL(req.url, "http://localhost").searchParams.get("legacy_v1") : null);
      if (queryLegacyV1 === "1") {
        if (!row?.funded_at) return sendJson(res, 200, { contract_id: LEGACY_V1_CONTRACT, unlocked_stroops: "0" });
        try {
          const sequence = await accountSequence(fetchImpl, row.public_key);
          const me = decodeAccountId(row.public_key);
          if (sequence === null || !me) return sendJson(res, 200, { contract_id: LEGACY_V1_CONTRACT, unlocked_stroops: "0" });
          const nowSec = Math.floor(now() / 1000);
          const envl = buildInvokeTransaction({
            sourcePublicKey: row.public_key,
            sequence,
            action: { fn: "get_my_enterprise", args: [{ k: "account", raw: me }] },
            contractId: LEGACY_V1_CONTRACT,
            networkPassphrase: TESTNET_PASSPHRASE,
            nowSec,
            maxTimeSec: nowSec + 60,
          });
          const sim = await rpc(fetchImpl, "simulateTransaction", { transaction: envl });
          const first = sim && !sim.error && Array.isArray(sim.results) ? (sim.results[0] as Record<string, unknown> | undefined) : undefined;
          const map = decodeHireMap(first?.xdr);
          const cash = map?.get("cash");
          const locked = map?.get("locked_cash");
          const unlocked = typeof cash === "bigint" ? cash - (typeof locked === "bigint" ? locked : 0n) : 0n;
          return sendJson(res, 200, {
            contract_id: LEGACY_V1_CONTRACT,
            unlocked_stroops: (unlocked > 0n ? unlocked : 0n).toString(),
          });
        } catch {
          return sendJson(res, 200, { contract_id: LEGACY_V1_CONTRACT, unlocked_stroops: "0" });
        }
      }
      const queryHire = req.query?.hire ?? (req.url ? new URL(req.url, "http://localhost").searchParams.get("hire") : null);
      if (queryHire === "1") {
        if (!row?.funded_at) return sendJson(res, 200, { hire_state: null });
        try {
          const sequence = await accountSequence(fetchImpl, row.public_key);
          if (sequence === null) throw new Error("unavailable");
          const state = await readHireState(fetchImpl, rpc, row.public_key, sequence, now(), HORIZON_URL);
          if (!state) throw new Error("unavailable");
          return sendJson(res, 200, { hire_state: state });
        } catch {
          return sendJson(res, 502, { error: "Could not read Testnet turns. Please try again." });
        }
      }
      let hasEnterprise: boolean | null = null;
      if (row?.funded_at) {
        try {
          const sequence = await accountSequence(fetchImpl, row.public_key);
          if (sequence !== null) {
            const me = decodeAccountId(row.public_key);
            if (me) {
              const envl = buildInvokeTransaction({
                sourcePublicKey: row.public_key,
                sequence,
                action: { fn: "get_my_enterprise", args: [{ k: "account", raw: me }] },
                networkPassphrase: TESTNET_PASSPHRASE,
                nowSec: Math.floor(now() / 1000),
                maxTimeSec: Math.floor(now() / 1000) + 60,
              });
              const sim = await rpc(fetchImpl, "simulateTransaction", { transaction: envl });
              if (sim && typeof sim.error === "string") hasEnterprise = /Error\(Contract, #8\)/.test(sim.error) ? false : null;
              else if (sim && typeof sim.transactionData === "string") hasEnterprise = true;
            }
          }
        } catch {
          hasEnterprise = null;
        }
      }
      let usdcBalance: string | null = null;
      if (row?.funded_at) {
        try {
          const hr = await fetchImpl(HORIZON_URL + "/accounts/" + row.public_key, { headers: { Accept: "application/json" } });
          if (hr.ok) {
            const acc = (await hr.json()) as { balances?: Array<Record<string, unknown>> };
            const b = (acc.balances ?? []).find((x) => x.asset_code === "USDC" && x.asset_issuer === TEST_USDC_ISSUER);
            usdcBalance = b && typeof b.balance === "string" ? b.balance : "0";
          }
        } catch {
          usdcBalance = null;
        }
      }
      return sendJson(res, 200, { available: Boolean(row), funded: Boolean(row?.funded_at), has_enterprise: hasEnterprise, usdc_balance: usdcBalance });
    }
    if (!row) return sendJson(res, 409, { error: "No Testnet account yet. Sign in with Google again." });
    if (!row.funded_at) return sendJson(res, 409, { error: "Your Testnet account is still being funded. Try again shortly." });

    if (isCrossSiteWrite(req)) return sendJson(res, 403, { error: "Cross-site request blocked." });
    const parsed = parseJsonBody(req.body, 4096);
    if (!parsed.ok) return sendJson(res, parsed.status, { error: parsed.error });
    const body = parsed.data;
    const idem = body.idempotency_key;
    if (typeof idem !== "string" || !IDEM_RE.test(idem)) return sendJson(res, 400, { error: "A valid idempotency_key is required." });
    // Targets arrive as server-issued opaque rival ids. Resolve only from the current contract list.
    let resolvedBody: Record<string, unknown> = body;
    const paramsIn = body.params && typeof body.params === "object" && !Array.isArray(body.params) ? (body.params as Record<string, unknown>) : null;
    if (body.action === "attack" || body.action === "scout_enterprise") {
      const field = body.action === "attack" ? "defender" : "target";
      if (!paramsIn) return sendJson(res, 400, { error: "Choose a rival from the Rivals list." });
      const idField = field + "_id";
      const conflicting = ["defender", "target", "defender_username", "target_username", "defender_id", "target_id", "address", "owner"].filter(k => k !== idField && k in paramsIn);
      if (conflicting.length || !(idField in paramsIn)) {
        return sendJson(res, 400, { error: "Choose a rival from the Rivals list. If the list looks old, refresh the page." });
      }
      const id = paramsIn[idField];
      if (typeof id !== "string" || !RIVAL_ID_RE.test(id)) {
        return sendJson(res, 404, { error: "That rival is no longer available. Refresh the Rivals list and choose again." });
      }
      try {
        const key = await rivalKey(env as unknown as Parameters<typeof rivalKey>[0]);
        if (!key) return sendJson(res, 502, { error: "Target lookup unavailable." });
        const sequence = await accountSequence(fetchImpl, row.public_key);
        if (sequence === null) return sendJson(res, 502, { error: "Target lookup unavailable." });
        const listed = await readPublicRivals(fetchImpl, rpc, row.public_key, sequence, now(), key);
        if (!listed) return sendJson(res, 502, { error: "Target lookup unavailable." });
        const resolved = await resolveRival(id, row.public_key, key, listed.roundId, listed.owners, body.action);
        if (!resolved.ok) return sendJson(res, resolved.status, { error: resolved.error });
        const { [idField]: _drop, ...rest } = paramsIn;
        void _drop;
        resolvedBody = { ...body, params: { ...rest, [field]: resolved.address } };
      } catch {
        return sendJson(res, 502, { error: "Target lookup unavailable." });
      }
    }
    const legacyV1 = body.legacy_v1 === true;
    if (legacyV1 && body.action !== "withdraw_cash") {
      return sendJson(res, 400, { error: "Only withdraw_cash is allowed on the retired v1 contract." });
    }
    const targetContractId = legacyV1 ? LEGACY_V1_CONTRACT : GAME_CONTRACT;
    const v = validateAction(row.public_key, resolvedBody);
    if (!v.ok) return sendJson(res, 400, { error: v.error });
    const action = v.action;
    const requestHash = await sha256Hex(targetContractId + ":" + canonical(action.fn, paramsIn ?? body.params));

    // Idempotency: claim the key first; replays return the stored outcome.
    let retrying = false;
    try {
      const ins = await sbInsert(fetchImpl, config, "me_custodial_actions", {
        google_user_id: sub,
        idempotency_key: idem,
        request_hash: requestHash,
        action: action.fn,
        status: "pending",
      });
      if (!ins.ok) {
        if (ins.status !== 409) return sendJson(res, 502, { error: "Could not start action." });
        const prev = (await sbSelect(
          fetchImpl,
          config,
          "me_custodial_actions",
          "select=request_hash,status,tx_hash,action,updated_at,valid_until,attempts&google_user_id=eq." + sub + "&idempotency_key=eq." + idem + "&limit=1"
        ))[0] as Record<string, unknown> | undefined;
        if (!prev) return sendJson(res, 409, { error: "Duplicate request." });
        if (prev.request_hash !== requestHash) return sendJson(res, 409, { error: "This idempotency key was already used for a different action." });
        if (prev.status === "submitted" && typeof prev.tx_hash === "string") return sendJson(res, 200, { tx_hash: prev.tx_hash, status: "submitted", replayed: true });
        if (prev.status === "failed") return sendJson(res, 409, { error: "This action already failed. Start a new one.", replayed: true });
        // Pending: honour the lease before touching anything.
        const updated = typeof prev.updated_at === "string" ? Date.parse(prev.updated_at) : NaN;
        if (!Number.isFinite(updated) || now() - updated < LEASE_MS) {
          return sendJson(res, 409, { error: "This action is already in progress.", replayed: true });
        }
        const prevHash = typeof prev.tx_hash === "string" && /^[0-9a-f]{64}$/.test(prev.tx_hash) ? prev.tx_hash : null;
        const settlePrev = async (confirmed: boolean) => {
          if (prev.action === "deposit_cash" || prev.action === "create_enterprise") {
            await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: idem, p_confirmed: confirmed });
          }
        };
        const casPrev = async (patch: Record<string, unknown>) =>
          sbPatchReturning(
            fetchImpl,
            config,
            "me_custodial_actions",
            "google_user_id=eq." + sub + "&idempotency_key=eq." + idem + "&status=eq.pending&updated_at=eq." + encodeURIComponent(String(prev.updated_at)),
            { ...patch, updated_at: new Date(now()).toISOString() }
          );
        if (prevHash) {
          const g = await rpc(fetchImpl, "getTransaction", { hash: prevHash });
          const st = g && typeof g.status === "string" ? g.status : null;
          if (st === "SUCCESS") {
            await casPrev({ status: "submitted" });
            await settlePrev(true);
            return sendJson(res, 200, { tx_hash: prevHash, status: "submitted", replayed: true });
          }
          if (st === "FAILED") {
            await casPrev({ status: "failed" });
            await settlePrev(false);
            return sendJson(res, 409, { error: "This action failed on Testnet. Start a new one.", replayed: true });
          }
          if (st !== "NOT_FOUND") return sendJson(res, 409, { error: "This action is already in progress.", replayed: true });
          // Not found: only safe to retry once the signed transaction's time bound has passed,
          // because before that the original could still land.
          const validUntil = typeof prev.valid_until === "string" ? Date.parse(prev.valid_until) : NaN;
          if (!Number.isFinite(validUntil) || now() < validUntil + EXPIRY_GRACE_MS) {
            return sendJson(res, 409, { error: "This action is still being confirmed.", replayed: true });
          }
        }
        // No transaction was ever prepared (no hash), or the prepared one expired without landing.
        // Claim the stale record atomically; only the winner may retry, so nothing is double-submitted.
        const claimed = await casPrev({ tx_hash: null, attempts: (typeof prev.attempts === "number" ? prev.attempts : 1) + 1 });
        if (claimed.length !== 1) return sendJson(res, 409, { error: "This action is already in progress.", replayed: true });
        await settlePrev(false);
        retrying = true;
      }
    } catch {
      return sendJson(res, 502, { error: "Could not start action." });
    }
    const userRate = actionLimiter.take("google:" + sub, now());
    // finish() also closes the claimed record if this request is rate limited.
    let reservationHeld = false;
    const finish = async (status: "submitted" | "failed", txHash: string | null) => {
      // Every failed outcome passed here is definite. Release funds reserved for the deposit cap too.
      if (status === "failed" && reservationHeld) {
        const released = await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: idem, p_confirmed: false });
        if (released !== null) reservationHeld = false;
      }
      try {
        await sbPatchReturning(fetchImpl, config, "me_custodial_actions", "google_user_id=eq." + sub + "&idempotency_key=eq." + idem, { status, tx_hash: txHash, updated_at: new Date(now()).toISOString() });
      } catch {
        /* best effort */
      }
    };

    if (!userRate.allowed) {
      await finish("failed", null);
      res.setHeader("Retry-After", String(userRate.retryAfterSec));
      return sendJson(res, 429, { error: "Too many actions. Please wait " + userRate.retryAfterSec + (userRate.retryAfterSec === 1 ? " second" : " seconds") + " and try again.", retry_after: userRate.retryAfterSec });
    }

    // Deposit cap (server-side) for deposits.
    let depositAmount: bigint | null = null;
    let reserved = false;
    let roundId = 1;
    if (action.fn === "deposit_cash" || action.fn === "create_enterprise") {
      const amtArg = action.args.find((a) => a.k === "i128") as { k: "i128"; v: bigint } | undefined;
      depositAmount = amtArg ? amtArg.v : null;
      try {
        const chain = await chainDeposits(fetchImpl, row.public_key);
        roundId = chain ? chain.roundId : 1;
        const chainTotal = chain ? chain.total : 0n;
        await reconcileReservations(fetchImpl, config, sub, row.public_key, roundId, idem, now());
        if (retrying) await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: idem, p_confirmed: false });
        const verdict = depositAmount === null ? "invalid" : await sbRpc(fetchImpl, config, "me_reserve_custodial_deposit", {
          p_wallet: row.public_key,
          p_round: roundId,
          p_amount: depositAmount.toString(),
          p_google: sub,
          p_idem: idem,
          p_chain_total: chainTotal.toString(),
          p_cap: CAP_STROOPS.toString(),
        });
        if (verdict === "over_cap") {
          await finish("failed", null);
          return sendJson(res, 409, { error: "Round limit reached ($1,000).", cap_stroops: CAP_STROOPS.toString(), deposited_stroops: chainTotal.toString() });
        }
        if (verdict !== "reserved" && verdict !== "already_reserved") {
          await finish("failed", null);
          return sendJson(res, 502, { error: "Could not check the round deposit limit." });
        }
        reserved = true;
        reservationHeld = true;
      } catch {
        await finish("failed", null);
        return sendJson(res, 502, { error: "Could not check the round deposit limit." });
      }
    }

    const seed = await decryptSeed(env, sub, row);
    if (!seed) {
      await finish("failed", null);
      return sendJson(res, 500, { error: "Account key unavailable." });
    }
    try {
      const pubRaw = decodeStellarPublicKey(row.public_key);
      if (!pubRaw) throw new Error("bad key");
      const sequence = await accountSequence(fetchImpl, row.public_key);
      if (sequence === null) {
        await finish("failed", null);
        return sendJson(res, 502, { error: "Testnet is unavailable." });
      }
      const maxTimeSec = Math.floor(now() / 1000) + TX_VALID_SEC;
      const base = { sourcePublicKey: row.public_key, sequence, action, networkPassphrase: TESTNET_PASSPHRASE, nowSec: Math.floor(now() / 1000), maxTimeSec };
      const simEnvelope = buildInvokeTransaction(base);
      const sim = await rpc(fetchImpl, "simulateTransaction", { transaction: simEnvelope });
      if (!sim || typeof sim.error === "string" || typeof sim.transactionData !== "string") {
        await finish("failed", null);
        return sendJson(res, 422, { error: contractErrorText(sim && typeof sim.error === "string" ? sim.error : "", sim?.events, action.fn) });
      }
      const results = Array.isArray(sim.results) ? (sim.results as Record<string, unknown>[]) : [];
      const auth = Array.isArray(results[0]?.auth) ? (results[0].auth as unknown[]).filter((a): a is string => typeof a === "string") : [];
      const minFee = typeof sim.minResourceFee === "string" && /^[0-9]{1,12}$/.test(sim.minResourceFee) ? Number(sim.minResourceFee) : 0;
      const unsigned = buildInvokeTransaction({ ...base, sorobanDataB64: sim.transactionData, authB64: auth, fee: BASE_FEE + minFee });
      if (!inspectEnvelopeForSigning(unsigned, row.public_key, TESTNET_PASSPHRASE)) {
        await finish("failed", null);
        return sendJson(res, 500, { error: "Transaction failed the safety check." });
      }
      const hash = await transactionSignatureBase(unsigned, TESTNET_PASSPHRASE);
      if (!hash) {
        await finish("failed", null);
        return sendJson(res, 500, { error: "Transaction failed the safety check." });
      }
      const key = await importSeedForSigning(seed, pubRaw);
      const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", key, hash as BufferSource));
      const signed = attachSignature(unsigned, pubRaw, sig);
      if (!signed) throw new Error("sign");
      // Record the hash and validity bound BEFORE submitting, so a crash mid-submit leaves a
      // pending record that recovery can check on chain instead of blindly retrying.
      const txHash = hex(hash);
      const marked = await sbPatchReturning(
        fetchImpl,
        config,
        "me_custodial_actions",
        "google_user_id=eq." + sub + "&idempotency_key=eq." + idem + "&status=eq.pending",
        { tx_hash: txHash, valid_until: new Date(maxTimeSec * 1000).toISOString(), updated_at: new Date(now()).toISOString() }
      );
      if (marked.length !== 1) throw new Error("lost lease");
      // A merge may have happened while this action was being prepared.
      const latest = await sbSelect(fetchImpl, config, "me_usernames", "select=wallet_address&google_user_id=eq." + sub + "&limit=1").catch(() => null);
      if (!latest) {
        await finish("failed", txHash);
        if (reserved) await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: idem, p_confirmed: false });
        return sendJson(res, 409, { error: "Your account changed before this action was sent. Nothing was submitted." });
      }
      const sent = await rpc(fetchImpl, "sendTransaction", { transaction: signed });
      if (sent && sent.status === "ERROR") {
        await finish("failed", txHash);
        if (reserved) await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: idem, p_confirmed: false });
        return sendJson(res, 502, { error: "Testnet did not accept the transaction." });
      }
      if (!sent || sent.status === "TRY_AGAIN_LATER") {
        // Unknown outcome: keep pending with the hash; lease recovery re-checks the chain.
        return sendJson(res, 202, { tx_hash: txHash, status: "pending", action: action.fn });
      }
      let status = "pending";
      let scoutResult: ReturnType<typeof decodeScoutResult> = null;
      let attackResult: ReturnType<typeof attackOutcomeFromTx> = null;
      for (let i = 0; i < 10; i++) {
        await sleep(1000);
        const g = await rpc(fetchImpl, "getTransaction", { hash: txHash });
        if (g && typeof g.status === "string" && g.status !== "NOT_FOUND") {
          status = g.status;
          if (action.fn === "scout_enterprise" && status === "SUCCESS") scoutResult = decodeScoutResult(g.returnValue);
          if (action.fn === "attack" && status === "SUCCESS") attackResult = attackOutcomeFromTx(g, row.public_key);
          break;
        }
      }
      if (status === "FAILED") {
        await finish("failed", txHash);
        if (reserved) await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: idem, p_confirmed: false });
        return sendJson(res, 422, { error: "The transaction failed on Testnet.", tx_hash: txHash });
      }
      await finish("submitted", txHash);
      if (reserved && status === "SUCCESS") {
        await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: idem, p_confirmed: true });
      }
      // If still pending on chain, the reservation stays held until lease recovery settles it.
      return sendJson(res, 200, { tx_hash: txHash, status: status === "SUCCESS" ? "success" : "pending", action: action.fn, ...(scoutResult ? { scout: scoutResult } : {}), ...(attackResult ? { attack: attackResult } : {}) });
    } catch {
      // If the hash was already recorded, the transaction may have been submitted: leave the
      // record pending so lease recovery checks the chain instead of allowing a double submit.
      let recorded = false;
      try {
        const cur = (await sbSelect(fetchImpl, config, "me_custodial_actions", "select=tx_hash,status&google_user_id=eq." + sub + "&idempotency_key=eq." + idem + "&limit=1"))[0] as Record<string, unknown> | undefined;
        recorded = Boolean(cur && typeof cur.tx_hash === "string");
      } catch {
        recorded = true;
      }
      if (recorded) return sendJson(res, 202, { status: "pending", action: action.fn });
      await finish("failed", null);
      if (reserved) await sbRpc(fetchImpl, config, "me_settle_custodial_deposit", { p_google: sub, p_idem: idem, p_confirmed: false });
      return sendJson(res, 502, { error: "Action failed." });
    } finally {
      seed.fill(0);
    }
  };
}

function readProcEnv(): Record<string, string | undefined> {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return {
    SUPABASE_URL: proc?.env?.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: proc?.env?.SUPABASE_SERVICE_ROLE_KEY,
    ME_SESSION_SECRET: proc?.env?.ME_SESSION_SECRET,
  };
}

export default createCustodialHandler();
