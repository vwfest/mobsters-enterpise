/**
 * /api/google — Google sign-in through Supabase Auth (PKCE), server-verified.
 *   GET                          -> { enabled, signed_in, username, linked_wallet, player_id }
 *   GET  ?action=config          -> { enabled, supabase_url, anon_key }  (anon key is public by design)
 *   POST { action: "exchange", access_token } -> verifies the Supabase JWT, sets HttpOnly Google session
 *   POST { action: "link" }      -> links the Google account to the wallet-verified username (both sessions required)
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
import { deriveKey, isCrossSiteWrite, opaqueIdFor, readSession } from "./_lib/auth.js";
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
import { sbPatchReturning, sbSelect } from "./_lib/store.js";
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
        return sendJson(res, 200, {
          enabled,
          signed_in: true,
          username: row?.username ?? null,
          linked_wallet: Boolean(row?.wallet_address),
          player_id: row && idKey ? await opaqueIdFor(idKey, row.wallet_address ?? "google:" + sub) : null,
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
      res.setHeader("Set-Cookie", googleCookieHeader(token, GOOGLE_TTL_SEC));
      // Step 3: provision the server-held TESTNET account. Failure never blocks sign-in;
      // the result (and never the address or secret) is reported as a status flag.
      let custodial: "ready" | "pending" | "unavailable" = "unavailable";
      const prov = await ensureCustodialAccount(fetchImpl, config, (deps.custodyEnv ?? readCustodyEnv)(), claims.sub, now());
      if (prov.ok) custodial = prov.funded ? "ready" : "pending";
      try {
        const row = await rowBy(fetchImpl, config, "google_user_id", claims.sub);
        return sendJson(res, 200, { enabled: true, signed_in: true, username: row?.username ?? null, linked_wallet: Boolean(row?.wallet_address), custodial });
      } catch {
        return sendJson(res, 502, { error: "Account service unavailable." });
      }
    }

    if (action === "link") {
      const sub = await readGoogleSession(req, env, now());
      const walletSession = await readSession(req, env, now());
      if (!sub) return sendJson(res, 401, { error: "Sign in with Google first." });
      if (!walletSession) return sendJson(res, 401, { error: "Verify your wallet with Freighter first." });
      try {
        const g = await rowBy(fetchImpl, config, "google_user_id", sub);
        const w = await rowBy(fetchImpl, config, "wallet_address", walletSession.w);

        if (g && w && g.player_uid === w.player_uid) {
          return sendJson(res, 200, { linked: true, username: w.username });
        }
        if (w && w.google_user_id && w.google_user_id !== sub) {
          return sendJson(res, 409, { error: "This wallet is already linked to a different Google account." });
        }
        if (g && g.wallet_address && g.wallet_address !== walletSession.w) {
          return sendJson(res, 409, { error: "This Google account is already linked to a different wallet." });
        }
        if (g && w) {
          // Both already own usernames: linking would orphan one. Refuse rather than take over either.
          return sendJson(res, 409, {
            error: "Both this Google account and this wallet already have usernames (" + g.username + " and " + w.username + "). They cannot be merged.",
          });
        }
        if (w && !g) {
          const updated = await sbPatchReturning(
            fetchImpl,
            config,
            "me_usernames",
            "player_uid=eq." + encodeURIComponent(w.player_uid) + "&google_user_id=is.null",
            { google_user_id: sub }
          );
          if (updated.length !== 1) return sendJson(res, 409, { error: "Link changed concurrently. Please retry." });
          return sendJson(res, 200, { linked: true, username: w.username });
        }
        if (g && !w) {
          const updated = await sbPatchReturning(
            fetchImpl,
            config,
            "me_usernames",
            "player_uid=eq." + encodeURIComponent(g.player_uid) + "&wallet_address=is.null",
            { wallet_address: walletSession.w }
          );
          if (updated.length !== 1) return sendJson(res, 409, { error: "Link changed concurrently. Please retry." });
          return sendJson(res, 200, { linked: true, username: g.username });
        }
        return sendJson(res, 409, { error: "Choose a username first, then link." });
      } catch {
        return sendJson(res, 502, { error: "Account service unavailable." });
      }
    }

    return sendJson(res, 400, { error: "Unknown action." });
  };
}

export default createGoogleHandler();
