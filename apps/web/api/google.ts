/**
 * /api/google — Google sign-in through Supabase Auth (PKCE), server-verified.
 *   GET                          -> { enabled, signed_in, username, linked_wallet, player_id }
 *   GET  ?action=config          -> { enabled, supabase_url, anon_key }  (anon key is public by design)
 *   POST { action: "exchange", access_token } -> verifies the Supabase JWT, sets HttpOnly Google session
 *   POST { action: "link" }      -> links the Google account to the wallet-verified username (both sessions required)
 *    POST { action: "merge", confirm: true } -> explicitly retires a duplicate Google profile and keeps the wallet profile
 *   POST { action: "logout" }    -> clears the Google session
 * Email is never read into our tables, stored, or returned.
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
import { decodeStellarPublicKey, deriveKey, isCrossSiteWrite, opaqueIdFor, readSession, sessionCookieHeader } from "./_lib/auth.js";
import {
  GOOGLE_TTL_SEC,
  googleCookieHeader,
  issueGoogleSession,
  makeJwksFetcher,
  readGoogleEnv,
  readGoogleSession,
  verifySupabaseJwt,
  type GoogleEnv,
} from "./_lib/googleJwt.js";
import { sbSelect } from "./_lib/store.js";
import type { HandlerDeps } from "./_lib/supabase.js";
import { ensureCustodialAccount, readCustodyEnv, type CustodyEnv } from "./_lib/custody.js";

export interface GoogleDeps extends Omit<HandlerDeps, "env"> {
  env?: () => GoogleEnv;
  jwks?: () => Promise<import("./_lib/googleJwt.js").Jwk[] | null>;
  custodyEnv?: () => CustodyEnv;
}

const LIMIT_PER_MIN = 30;
const WINDOW_MS = 60_000;
const defaultLimiter = createRateLimiter();

interface OwnerRow {
  player_uid: string;
  wallet_address: string | null;
  google_user_id: string | null;
  username: string;
}

async function rowBy(fetchImpl: typeof fetch, cfg: { url: string; serviceKey: string }, col: string, val: string): Promise<OwnerRow | null> {
  const rows = await sbSelect(fetchImpl, cfg, "me_usernames", "select=player_uid,wallet_address,google_user_id,username&" + col + "=eq." + encodeURIComponent(val) + "&limit=1");
  const r = rows[0] as Record<string, unknown> | undefined;
  if (!r || typeof r.username !== "string") return null;
  return {
    player_uid: String(r.player_uid ?? ""),
    wallet_address: typeof r.wallet_address === "string" ? r.wallet_address : null,
    google_user_id: typeof r.google_user_id === "string" ? r.google_user_id : null,
    username: r.username,
  };
}

export function createGoogleHandler(deps: GoogleDeps = {}) {
  const getEnv = deps.env ?? readGoogleEnv;
  const fetchImpl = (deps.fetchImpl ?? globalThis.fetch.bind(globalThis)) as typeof fetch;
  const now = deps.now ?? Date.now;
  const limiter = deps.rateLimiter ?? defaultLimiter;

  return async function googleHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
    applySecurityHeaders(req, res);
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") return sendJson(res, 204, {});
    if (method !== "GET" && method !== "POST") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      return sendJson(res, 405, { error: "Method not allowed." });
    }
    const rate = limiter.check("google:" + getClientIp(req), LIMIT_PER_MIN, WINDOW_MS, now());
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSec));
      return sendJson(res, 429, { error: "Too many requests. Please slow down." });
    }
    const env = getEnv();
    const config = getSupabaseConfig(env);
    const anon = typeof env.SUPABASE_ANON_KEY === "string" ? env.SUPABASE_ANON_KEY.trim() : "";
    const enabled = Boolean(config && anon);

    if (method === "GET") {
      if (readQueryParam(req, "action") === "config") {
        if (!enabled || !config) return sendJson(res, 200, { enabled: false });
        return sendJson(res, 200, { enabled: true, supabase_url: config.url, anon_key: anon });
      }
      if (!config) return sendJson(res, 200, { enabled: false, signed_in: false });
      const sub = await readGoogleSession(req, env, now());
      if (!sub) return sendJson(res, 200, { enabled, signed_in: false });
      try {
        const row = await rowBy(fetchImpl, config, "google_user_id", sub);
        const idKey = await deriveKey(env, "opaque-id-v1");
        // Separate identities: a Google profile is always its own player, even if it was
        // linked to a wallet in the past. Link columns are kept in the DB but not used.
        return sendJson(res, 200, {
          enabled,
          signed_in: true,
          username: row?.username ?? null,
          linked_wallet: false,
          player_id: row && idKey ? await opaqueIdFor(idKey, "google:" + sub) : null,
          can_merge: false,
          conflict: false,
        });
      } catch {
        return sendJson(res, 502, { error: "Account service unavailable." });
      }
    }

    if (isCrossSiteWrite(req)) return sendJson(res, 403, { error: "Cross-site request blocked." });
    const parsed = parseJsonBody(req.body, 12_288);
    if (!parsed.ok) return sendJson(res, parsed.status, { error: parsed.error });
    let action = parsed.data.action;

    if (action === "logout") {
      res.setHeader("Set-Cookie", googleCookieHeader("", 0));
      return sendJson(res, 200, { ok: true });
    }
    if (!config) return sendJson(res, 200, { configured: false });

    const rawHint = parsed.data.wallet_hint;
    if (rawHint !== undefined && rawHint !== null && (typeof rawHint !== "string" || !decodeStellarPublicKey(rawHint))) {
      return sendJson(res, 400, { error: "Invalid wallet profile hint." });
    }
    // A browser hint can only defer provisioning or reject a mismatched wallet.
    // It never authorizes linking or merging.

    if (action === "exchange_code") {
      if (!enabled) return sendJson(res, 200, { enabled: false });
      const code = parsed.data.code;
      const verifier = parsed.data.code_verifier;
      if (typeof code !== "string" || !/^[A-Za-z0-9._~-]{8,512}$/.test(code)) return sendJson(res, 400, { error: "Invalid authorization code." });
      if (typeof verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return sendJson(res, 400, { error: "Invalid PKCE verifier." });
      let accessToken: unknown = null;
      try {
        const tr = await fetchImpl(config.url + "/auth/v1/token?grant_type=pkce", {
          method: "POST",
          headers: { apikey: anon, "Content-Type": "application/json" },
          body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
        });
        if (!tr.ok) return sendJson(res, 401, { error: "Google sign-in could not be completed." });
        const td = (await tr.json()) as Record<string, unknown>;
        accessToken = td.access_token;
      } catch {
        return sendJson(res, 502, { error: "Sign-in service unavailable." });
      }
      parsed.data.access_token = accessToken;
      action = "exchange";
    }

    if (action === "exchange") {
      if (!enabled) return sendJson(res, 200, { enabled: false });
      const jwks = deps.jwks ?? makeJwksFetcher(config.url, fetchImpl, now);
      const refresh = deps.jwks ?? makeJwksFetcher(config.url, fetchImpl, now, true);
      const claims = await verifySupabaseJwt(parsed.data.access_token, { supabaseUrl: config.url, jwks, refreshJwks: refresh, nowMs: now() });
      if (!claims) return sendJson(res, 401, { error: "Google sign-in could not be verified." });
      if (claims.provider !== "google") return sendJson(res, 401, { error: "Only Google sign-in is accepted." });
      const token = await issueGoogleSession(env, claims.sub, now());
      if (!token) return sendJson(res, 503, { error: "Sessions are not configured." });
      // Wallet OR Google, never both: a successful Google sign-in ends any wallet session.
      res.setHeader("Set-Cookie", [
        googleCookieHeader(token, GOOGLE_TTL_SEC),
        sessionCookieHeader("", 0),
      ]);
      // Google and wallet identities are fully separate: no auto-link, no merge.
      let custodial: "ready" | "pending" | "unavailable" | "not_needed" | "dormant" = "unavailable";
      try {
        const sub = claims.sub;
        const prov = await ensureCustodialAccount(fetchImpl, config, (deps.custodyEnv ?? readCustodyEnv)(), sub, now());
        if (prov.ok) custodial = prov.funded ? "ready" : "pending";
        const row = await rowBy(fetchImpl, config, "google_user_id", sub);
        return sendJson(res, 200, {
          enabled: true, signed_in: true, username: row?.username ?? null,
          linked_wallet: false, custodial,
        });
      } catch {
        return sendJson(res, 502, { error: "Account service unavailable." });
      }
    }

    if (action === "continue_google_only") {
      const sub = await readGoogleSession(req, env, now());
      if (!sub) return sendJson(res, 401, { error: "Sign in with Google first." });
      if (parsed.data.confirm !== true) return sendJson(res, 400, { error: "Confirm that you want to play with Google only." });
      // The browser must first sign out of its wallet. Never let this action bypass an active wallet session.
      const ws = await readSession(req, env, now());
      if (ws) return sendJson(res, 409, { error: "Disconnect your wallet first." });
      try {
        const prov = await ensureCustodialAccount(fetchImpl, config, (deps.custodyEnv ?? readCustodyEnv)(), sub, now());
        return sendJson(res, 200, { ok: true, custodial: prov.ok ? (prov.funded ? "ready" : "pending") : "unavailable" });
      } catch {
        return sendJson(res, 502, { error: "Account service unavailable." });
      }
    }

    if (action === "merge") {
      return sendJson(res, 410, { error: "Google and wallet profiles are separate. Sign in with one or the other." });
    }

    if (action === "link") {
      return sendJson(res, 410, { error: "Google and wallet profiles are separate. Sign in with one or the other." });
    }

    return sendJson(res, 400, { error: "Unknown action." });
  };
}

export default createGoogleHandler();
