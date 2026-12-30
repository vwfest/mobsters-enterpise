/**
 * /api/deposit-cap — website-only $1,000 per-player per-round deposit cap.
 *   GET  -> { round_id, deposited_stroops, cap_stroops, source }  (session required)
 *   POST { amount_stroops, round_id } -> records a website deposit in the server fallback log.
 * The preferred source is the contract's cash_deposited events for the current round.
 * This is a UI cap only: direct contract calls bypass it.
 */
import {
  applySecurityHeaders,
  createRateLimiter,
  getClientIp,
  getSupabaseConfig,
  parseJsonBody,
  readQueryParam,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from "./_lib/supabase.js";
import { decodeStellarPublicKey, isCrossSiteWrite, readAuthEnv, readSession } from "./_lib/auth.js";
import { readGoogleSession } from "./_lib/googleJwt.js";
import { sbInsert, sbSelect } from "./_lib/store.js";
import { parseDepositEvent, parseRoundIdFromConfigEvent } from "./_lib/eventXdr.js";
import { fetchContractEvents } from "./_lib/contractEvents.js";
import type { AuthDeps } from "./auth.js";
import { createActionLimiter } from "./_lib/custodialLimits.js";

export const CONTRACT_ID = "CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const CAP_STROOPS = 10_000_000_000n; // $1,000
const LIMIT_PER_MIN = 60;
const WINDOW_MS = 60_000;
const defaultLimiter = createRateLimiter();
const defaultActionLimiter = createActionLimiter();

function waitMessage(seconds: number): string {
  return "Please wait " + seconds + (seconds === 1 ? " second" : " seconds") + " and try again.";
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

async function fetchAllEvents(fetchImpl: typeof fetch): Promise<unknown[] | null> {
  return fetchContractEvents((method, params) => rpc(fetchImpl, method, params), CONTRACT_ID);
}

export interface ChainDepositView {
  roundId: number;
  totalFor(wallet: string): bigint;
}

export function summarizeChainEvents(events: unknown[]): ChainDepositView {
  let roundId = 1;
  const deposits = events.map(parseDepositEvent).filter((d): d is NonNullable<typeof d> => d !== null);
  for (const e of events) {
    const r = parseRoundIdFromConfigEvent(e);
    if (r !== null && r > roundId) roundId = r;
  }
  for (const d of deposits) if (d.roundId > roundId) roundId = d.roundId;
  return {
    roundId,
    totalFor(wallet: string) {
      let t = 0n;
      for (const d of deposits) if (d.owner === wallet && d.roundId === roundId) t += d.amountStroops;
      return t;
    },
  };
}

async function serverTotal(fetchImpl: typeof fetch, cfg: { url: string; serviceKey: string }, wallet: string, roundId: number): Promise<bigint> {
  const rows = await sbSelect(
    fetchImpl,
    cfg,
    "me_deposit_log",
    "select=amount_stroops&wallet_address=eq." + wallet + "&round_id=eq." + roundId + "&limit=10000"
  );
  let t = 0n;
  for (const r of rows) {
    const v = (r as Record<string, unknown>)?.amount_stroops;
    try {
      const b = BigInt(typeof v === "number" || typeof v === "string" ? v : 0);
      if (b > 0n) t += b;
    } catch {
      /* ignore bad row */
    }
  }
  return t;
}

export function createDepositCapHandler(deps: AuthDeps = {}) {
  const getEnv = deps.env ?? readAuthEnv;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const now = deps.now ?? Date.now;
  const limiter = deps.rateLimiter ?? defaultLimiter;
  const actionLimiter = deps.rateLimiter ? createActionLimiter() : defaultActionLimiter;

  return async function depositCapHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
    applySecurityHeaders(req, res);
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") return sendJson(res, 204, {});
    if (method !== "GET" && method !== "POST") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      return sendJson(res, 405, { error: "Method not allowed." });
    }
    const env = getEnv();
    if (method === "POST" && isCrossSiteWrite(req)) return sendJson(res, 403, { error: "Cross-site request blocked." });
    let session = await readSession(req, env, now());
    // The Google UI explicitly selects its own custodial account, even if a separate wallet cookie exists.
    const wantCustodial = method === "GET" && readQueryParam(req, "mode") === "custodial";
    if (wantCustodial) session = null;
    const googleSub = session ? null : await readGoogleSession(req, env, now());
    if (!session && !googleSub) {
      const anon = limiter.check("deposit-cap:anon:" + getClientIp(req), LIMIT_PER_MIN, WINDOW_MS, now());
      if (!anon.allowed) {
        res.setHeader("Retry-After", String(anon.retryAfterSec));
        return sendJson(res, 429, { error: "Too many requests. " + waitMessage(anon.retryAfterSec) });
      }
      return sendJson(res, 401, { error: "Sign in with your wallet or Google first." });
    }
    const player = session ? "wallet:" + session.w : "google:" + googleSub;
    const rate = method === "POST" && session
      ? actionLimiter.take(player, now())
      : limiter.check("deposit-cap:read:" + player, 300, WINDOW_MS, now());
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSec));
      return sendJson(res, 429, { error: "Too many requests. " + waitMessage(rate.retryAfterSec) });
    }
    // Custodial deposits are recorded only by the server after a successful transaction.
    if (!session && method === "POST") return sendJson(res, 403, { error: "Google account deposits are recorded automatically after confirmation." });

    const config = getSupabaseConfig(env);
    if (!config) return sendJson(res, 200, { configured: false });

    let postAmount: bigint | null = null;
    if (method === "POST") {
      const parsed = parseJsonBody(req.body, 1024);
      if (!parsed.ok) return sendJson(res, parsed.status, { error: parsed.error });
      const raw = parsed.data.amount_stroops;
      if (typeof raw !== "string" || !/^[0-9]{1,11}$/.test(raw) || BigInt(raw) <= 0n || BigInt(raw) > CAP_STROOPS) {
        return sendJson(res, 400, { error: "amount_stroops must be a positive integer string up to the round cap." });
      }
      postAmount = BigInt(raw);
    }

    try {
      let wallet = session?.w ?? null;
      if (!wallet && googleSub) {
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(googleSub)) {
          return sendJson(res, 401, { error: "Sign in with Google first." });
        }
        const rows = await sbSelect(fetchImpl as typeof fetch, config, "me_custodial_accounts",
          "select=public_key&google_user_id=eq." + encodeURIComponent(googleSub) + "&limit=1");
        const key = (rows[0] as Record<string, unknown> | undefined)?.public_key;
        if (key !== undefined) {
          if (typeof key !== "string" || !decodeStellarPublicKey(key)) throw new Error("invalid custodial account");
          wallet = key;
        }
      }
      const events = await fetchAllEvents(fetchImpl as typeof fetch);
      const chain = events ? summarizeChainEvents(events) : null;
      const roundId = chain ? chain.roundId : 1;
      if (!wallet) {
        return sendJson(res, 200, { configured: true, round_id: roundId, deposited_stroops: "0", cap_stroops: CAP_STROOPS.toString(), source: "server_record" });
      }

      if (method === "POST" && postAmount !== null) {
        const ins = await sbInsert(fetchImpl, config, "me_deposit_log", {
          wallet_address: wallet,
          round_id: roundId,
          amount_stroops: postAmount.toString(),
        });
        if (!ins.ok) return sendJson(res, 502, { error: "Could not record deposit." });
      }

      const server = await serverTotal(fetchImpl as typeof fetch, config, wallet, roundId);
      const chainTotal = chain ? chain.totalFor(wallet) : null;
      const deposited = chainTotal !== null && chainTotal > server ? chainTotal : server;
      return sendJson(res, 200, {
        configured: true,
        round_id: roundId,
        deposited_stroops: deposited.toString(),
        cap_stroops: CAP_STROOPS.toString(),
        source: chainTotal !== null && chainTotal > server ? "contract_events" : "server_record",
      });
    } catch {
      return sendJson(res, 502, { error: "Deposit cap service unavailable." });
    }
  };
}

export default createDepositCapHandler();
