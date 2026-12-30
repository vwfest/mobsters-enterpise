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
import { decodeStellarPublicKey, deriveKey, isCrossSiteWrite, opaqueIdFor, readSession } from "./_lib/auth.js";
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
        const ws = await readSession(req, env, now());
        const w = ws ? await rowBy(fetchImpl, config, "wallet_address", ws.w) : null;
        const wsId = ws && idKey ? await opaqueIdFor(idKey, ws.w) : null;
        const canMerge = Boolean(
          ws && row && !row.wallet_address &&
          (!w || !w.google_user_id || w.google_user_id === sub)
        );
        const conflict = Boolean(
          ws && (
            (row?.wallet_address && row.wallet_address !== ws.w) ||
            (w?.google_user_id && w.google_user_id !== sub)
          )
        );
        return sendJson(res, 200, {
          enabled,
          signed_in: true,
          username: row?.username ?? null,
          linked_wallet: Boolean(row?.wallet_address),
          player_id: row && idKey ? await opaqueIdFor(idKey, row.wallet_address ?? "google:" + sub) : null,
          wallet_player_id: wsId,
          can_merge: canMerge,
          wallet_username: w?.username ?? null,
          conflict,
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
    const hint = typeof rawHint === "string" ? rawHint : null;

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
      // Provision a server-held TESTNET account only for Google-only players.
      // The wallet cookie is sent by the same-origin callback request.
      let custodial: "ready" | "pending" | "unavailable" | "not_needed" | "dormant" = "unavailable";
      let linkStatus: "linked" | "merge_required" | "verify_wallet" | "choose_username" | "conflict" | "retry" | null = null;
      let message: string | null = null;
      try {
        const sub = claims.sub;
        let row = await rowBy(fetchImpl, config, "google_user_id", sub);
        const ws = await readSession(req, env, now());

        if (row?.wallet_address) {
          if ((ws && ws.w !== row.wallet_address) || (hint && hint !== row.wallet_address)) {
            linkStatus = "conflict";
            message = "This Google account belongs to a different wallet profile. Connect that wallet to play live.";
          } else {
            linkStatus = "linked";
          }
        } else if (ws && (!hint || hint === ws.w)) {
          const w = await rowBy(fetchImpl, config, "wallet_address", ws.w);
          if (w?.google_user_id && w.google_user_id !== sub) {
            linkStatus = "conflict";
            message = "This wallet is already linked to a different Google account.";
          } else if (row) {
            linkStatus = "merge_required";
          } else if (w) {
            try {
              const updated = await sbPatchReturning(
                fetchImpl, config, "me_usernames",
                "player_uid=eq." + encodeURIComponent(w.player_uid) + "&google_user_id=is.null&wallet_address=eq." + encodeURIComponent(ws.w),
                { google_user_id: sub }
              );
              if (updated.length !== 1) throw new Error("concurrent link");
            } catch {
              // Re-read below: another identical request may have completed the same link.
            }
            row = await rowBy(fetchImpl, config, "google_user_id", sub);
            if (row && row.wallet_address === ws.w) linkStatus = "linked";
            else {
              const currentWallet = await rowBy(fetchImpl, config, "wallet_address", ws.w);
              if (currentWallet?.google_user_id && currentWallet.google_user_id !== sub) {
                linkStatus = "conflict";
                message = "This wallet is already linked to a different Google account.";
              } else if (row && !row.wallet_address) {
                linkStatus = "merge_required";
              } else {
                linkStatus = "retry";
                message = "Could not link Google to your wallet. Please try linking again.";
              }
            }
          } else {
            linkStatus = "choose_username";
          }
        } else if (hint) {
          linkStatus = "verify_wallet";
        } else {
          const prov = await ensureCustodialAccount(fetchImpl, config, (deps.custodyEnv ?? readCustodyEnv)(), sub, now());
          if (prov.ok) custodial = prov.funded ? "ready" : "pending";
        }

        row = await rowBy(fetchImpl, config, "google_user_id", sub);
        if (row?.wallet_address) {
          const c = await sbSelect(fetchImpl, config, "me_custodial_accounts", "select=google_user_id&google_user_id=eq." + sub + "&limit=1");
          custodial = c.length ? "dormant" : "not_needed";
        } else if (linkStatus) {
          custodial = "not_needed";
        }
        return sendJson(res, 200, {
          enabled: true, signed_in: true, username: row?.username ?? null,
          linked_wallet: Boolean(row?.wallet_address), custodial,
          link_status: linkStatus, ...(message ? { message } : {}),
        });
      } catch {
        // Fail closed: an identity lookup failure must not create a second profile.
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
        const row = await rowBy(fetchImpl, config, "google_user_id", sub);
        if (row?.wallet_address) return sendJson(res, 409, { error: "This Google account is linked to a wallet. Connect that wallet to play live." });
        const prov = await ensureCustodialAccount(fetchImpl, config, (deps.custodyEnv ?? readCustodyEnv)(), sub, now());
        return sendJson(res, 200, { ok: true, custodial: prov.ok ? (prov.funded ? "ready" : "pending") : "unavailable" });
      } catch {
        return sendJson(res, 502, { error: "Account service unavailable." });
      }
    }

    if (action === "merge") {
      const sub = await readGoogleSession(req, env, now());
      const ws = await readSession(req, env, now());
      if (!sub) return sendJson(res, 401, { error: "Sign in with Google first." });
      if (!ws) return sendJson(res, 401, { error: "Verify your wallet with Freighter first." });
      if (parsed.data.confirm !== true) return sendJson(res, 400, { error: "Confirm the merge first." });
      if (hint && hint !== ws.w) return sendJson(res, 409, { error: "Verify the connected wallet with Freighter first." });
      try {
        const g = await rowBy(fetchImpl, config, "google_user_id", sub);
        const w = await rowBy(fetchImpl, config, "wallet_address", ws.w);
        // If the client showed a confirmation, make sure another tab did not change the profiles.
        if (
          (parsed.data.google_username !== undefined && parsed.data.google_username !== (g?.username ?? null)) ||
          (parsed.data.wallet_username !== undefined && parsed.data.wallet_username !== (w ? w.username : null))
        ) {
          if (!(g && w && g.player_uid === w.player_uid)) {
            return sendJson(res, 409, { error: "Your profiles changed. Refresh and try again." });
          }
        }
        const r = await fetchImpl(config.url + "/rest/v1/rpc/me_merge_google_profile", {
          method: "POST",
          headers: { apikey: config.serviceKey, Authorization: "Bearer " + config.serviceKey, "Content-Type": "application/json" },
          body: JSON.stringify({ p_google: sub, p_wallet: ws.w }),
        });
        if (!r.ok) return sendJson(res, r.status === 409 ? 409 : 502, { error: "Could not merge profiles. Please try again." });
        const d = (await r.json()) as { status?: string; username?: string; retired_username?: string | null };
        if (d.status === "merged" || d.status === "already_linked") {
          return sendJson(res, 200, { linked: true, merged: true, username: d.username, retired_username: d.retired_username ?? null });
        }
        const errors: Record<string, string> = {
          google_linked: "This Google account is already linked to a different wallet.",
          wallet_linked: "This wallet is already linked to a different Google account.",
          pending: "A Testnet transaction is still finishing. Try merging again in a few minutes.",
          no_duplicate: "There is no separate Google profile to merge.",
        };
        return sendJson(res, 409, { error: errors[d.status ?? ""] ?? "Could not merge profiles." });
      } catch {
        return sendJson(res, 502, { error: "Account service unavailable." });
      }
    }

    if (action === "link") {
      const sub = await readGoogleSession(req, env, now());
      const walletSession = await readSession(req, env, now());
      if (!sub) return sendJson(res, 401, { error: "Sign in with Google first." });
      if (!walletSession) return sendJson(res, 401, { error: "Verify your wallet with Freighter first." });
      if (hint && hint !== walletSession.w) return sendJson(res, 409, { error: "Verify the connected wallet with Freighter first." });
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
            error: "Both this Google account and this wallet already have usernames (" + g.username + " and " + w.username + "). Use Merge into your wallet profile to keep the wallet username.",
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
        try {
          const g = await rowBy(fetchImpl, config, "google_user_id", sub);
          const w = await rowBy(fetchImpl, config, "wallet_address", walletSession.w);
          if (g && w && g.player_uid === w.player_uid) return sendJson(res, 200, { linked: true, username: w.username });
          if ((w?.google_user_id && w.google_user_id !== sub) || (g?.wallet_address && g.wallet_address !== walletSession.w) || (g && w)) {
            return sendJson(res, 409, { error: "Link changed concurrently. Refresh and try again." });
          }
        } catch {
          // Fall through to the unavailable response.
        }
        return sendJson(res, 502, { error: "Account service unavailable." });
      }
    }

    return sendJson(res, 400, { error: "Unknown action." });
  };
}

export default createGoogleHandler();
