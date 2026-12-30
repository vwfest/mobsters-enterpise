/**
 * /api/username — claim the required, unique player username.
 *   GET  ?username=X  -> { available, reason? }  (availability check, no wallet data)
 *   POST { username } -> requires a valid session; one username per wallet.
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
import {
  deriveKey,
  isCrossSiteWrite,
  opaqueIdFor,
  readAuthEnv,
  readSession,
  validateUsername,
} from "./_lib/auth.js";
import { sbInsert, sbSelect, usernameForWallet } from "./_lib/store.js";
import type { AuthDeps } from "./auth.js";

const WRITE_LIMIT_PER_MIN = 10;
const READ_LIMIT_PER_MIN = 60;
const WINDOW_MS = 60_000;
const defaultLimiter = createRateLimiter();

export function createUsernameHandler(deps: AuthDeps = {}) {
  const getEnv = deps.env ?? readAuthEnv;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const now = deps.now ?? Date.now;
  const limiter = deps.rateLimiter ?? defaultLimiter;

  return async function usernameHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
    applySecurityHeaders(req, res);
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") return sendJson(res, 204, {});
    if (method !== "GET" && method !== "POST") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      return sendJson(res, 405, { error: "Method not allowed." });
    }

    const ip = getClientIp(req);
    const rate = limiter.check(
      "username:" + method + ":" + ip,
      method === "POST" ? WRITE_LIMIT_PER_MIN : READ_LIMIT_PER_MIN,
      WINDOW_MS,
      now()
    );
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSec));
      return sendJson(res, 429, { error: "Too many requests. Please slow down." });
    }

    const env = getEnv();
    const config = getSupabaseConfig(env);

    if (method === "GET") {
      const check = validateUsername(readQueryParam(req, "username"));
      if (!check.ok) return sendJson(res, 200, { available: false, reason: check.error });
      if (!config) return sendJson(res, 200, { configured: false, available: false });
      try {
        const rows = await sbSelect(
          fetchImpl,
          config,
          "me_usernames",
          "select=username_key&username_key=eq." + encodeURIComponent(check.key) + "&limit=1"
        );
        return sendJson(res, 200, {
          configured: true,
          available: rows.length === 0,
          ...(rows.length ? { reason: "That username is taken." } : {}),
        });
      } catch {
        return sendJson(res, 502, { error: "Username service unavailable." });
      }
    }

    if (isCrossSiteWrite(req)) return sendJson(res, 403, { error: "Cross-site request blocked." });
    const parsed = parseJsonBody(req.body, 1024);
    if (!parsed.ok) return sendJson(res, parsed.status, { error: parsed.error });

    if (!config) return sendJson(res, 200, { configured: false, mode: "local", saved: false });

    const session = await readSession(req, env, now());
    if (!session) return sendJson(res, 401, { error: "Sign in with your wallet first." });

    const check = validateUsername(parsed.data.username);
    if (!check.ok) return sendJson(res, 400, { error: check.error });

    try {
      const existing = await usernameForWallet(fetchImpl, config, session.w);
      const idKey = await deriveKey(env, "opaque-id-v1");
      const playerId = idKey ? await opaqueIdFor(idKey, session.w) : null;
      if (existing) {
        if (existing.toLowerCase() === check.key) {
          return sendJson(res, 200, { configured: true, saved: true, username: existing, player_id: playerId });
        }
        return sendJson(res, 409, { error: "This wallet already has the username " + existing + ".", username: existing });
      }
      // The unique index on username_key makes concurrent duplicate claims race-safe:
      // exactly one insert wins, the loser gets 409 from the database.
      const ins = await sbInsert(fetchImpl, config, "me_usernames", {
        wallet_address: session.w,
        username: check.value,
        username_key: check.key,
      });
      if (ins.status === 409) {
        const mine = await usernameForWallet(fetchImpl, config, session.w);
        if (mine) return sendJson(res, 409, { error: "This wallet already has the username " + mine + ".", username: mine });
        return sendJson(res, 409, { error: "That username is taken." });
      }
      if (!ins.ok) return sendJson(res, 502, { error: "Could not save username." });
      return sendJson(res, 200, { configured: true, saved: true, username: check.value, player_id: playerId });
    } catch {
      return sendJson(res, 502, { error: "Username service unavailable." });
    }
  };
}

export default createUsernameHandler();
