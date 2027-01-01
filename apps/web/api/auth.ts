/**
 * /api/auth — wallet challenge-response for Live Sync.
 *   POST { action: "nonce",  address }               -> { nonce, message, expires_at }
 *   POST { action: "verify", address, nonce, signature } -> sets HttpOnly session cookie
 *   POST { action: "logout" }                        -> clears the cookie
 *   GET                                              -> { authenticated, username, player_id }
 * Responses never include a wallet address.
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
import { googleCookieHeader } from "./_lib/googleJwt.js";
import {
  SESSION_TTL_SEC,
  decodeStellarPublicKey,
  deriveKey,
  isCrossSiteWrite,
  issueSessionToken,
  opaqueIdFor,
  randomToken,
  readAuthEnv,
  readSession,
  sessionCookieHeader,
  sha256Hex,
  verifySep53Signature,
  type AuthEnv,
} from "./_lib/auth.js";
import { sbInsert, sbPatchReturning, sbSelect, usernameForWallet } from "./_lib/store.js";
import { RIVAL_ID_RE, rivalKey } from "./_lib/rivalTargets.js";
import { attachLiveIntel, publicRevenges, readHireState, readPendingRevenges, readPublicRivals, RivalIntelUnavailable, type PublicRevenge } from "./_lib/hireState.js";
import { attacksFromEvents } from "./_lib/attackFeed.js";
import { publicAttackCooldowns, type PublicAttackCooldown } from "./_lib/attackCooldowns.js";
import { activityFromEvents } from "./_lib/activityFeed.js";
import { fetchContractEvents } from "./_lib/contractEvents.js";
import { GAME_CONTRACT } from "./_lib/txGuard.js";
import { readGoogleSession } from "./_lib/googleJwt.js";
import { loadCustodial } from "./_lib/custody.js";

export const NONCE_TTL_MS = 5 * 60_000;
const NONCE_LIMIT_PER_MIN = 10;
const VERIFY_LIMIT_PER_MIN = 10;
const READ_LIMIT_PER_MIN = 120;
const WINDOW_MS = 60_000;
const MAX_BODY_BYTES = 4096;

export interface AuthDeps extends Omit<HandlerDeps, "env"> {
  env?: () => AuthEnv;
}

const defaultLimiter = createRateLimiter();

export function buildSignInMessage(address: string, nonce: string, expiresAtIso: string): string {
  return [
    "mobsters-enterprise wants you to sign in with your Stellar wallet.",
    "",
    "This signature only proves you own this wallet for the mobsters-enterprise player name.",
    "It does not approve any transaction or payment.",
    "",
    "Wallet: " + address,
    "Nonce: " + nonce,
    "Expires: " + expiresAtIso,
  ].join("\n");
}

export function createAuthHandler(deps: AuthDeps = {}) {
  const getEnv = deps.env ?? readAuthEnv;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const now = deps.now ?? Date.now;
  const limiter = deps.rateLimiter ?? defaultLimiter;

  return async function authHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
    applySecurityHeaders(req, res);
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") return sendJson(res, 204, {});
    if (method !== "GET" && method !== "POST") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      return sendJson(res, 405, { error: "Method not allowed." });
    }

    const env = getEnv();
    const config = getSupabaseConfig(env);
    const ip = getClientIp(req);

    if (method === "GET") {
      const rate = limiter.check("auth:get:" + ip, READ_LIMIT_PER_MIN, WINDOW_MS, now());
      if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSec));
        return sendJson(res, 429, { error: "Too many requests. Please slow down." });
      }
      if (!config) return sendJson(res, 200, { configured: false, authenticated: false });
      const session = await readSession(req, env, now());
      const feedQ = req.query?.feed ?? (req.url ? new URL(req.url, "http://localhost").searchParams.get("feed") : null);
      if (feedQ === "1") {
        try {
          let viewer: string | null = session?.w ?? null;
          if (!viewer && config) {
            const sub = await readGoogleSession(req, env, now());
            if (sub) {
              const row = await loadCustodial(fetchImpl, config, sub);
              viewer = row?.public_key ?? null;
            }
          }
          if (!viewer) return sendJson(res, 200, { attacks: [] });
          const rpc = async (_f: typeof fetch, method: string, params: unknown) => {
            if (method !== "simulateTransaction" && method !== "getEvents" && method !== "getHealth") return null;
            const res = await fetchImpl("https://soroban-testnet.stellar.org", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
            });
            if (!res.ok) return null;
            const data = (await res.json()) as { result?: Record<string, unknown> };
            return data.result ?? null;
          };
          const acc = await fetchImpl("https://horizon-testnet.stellar.org/accounts/" + viewer, { headers: { Accept: "application/json" } });
          if (!acc.ok) return sendJson(res, 200, { attacks: [] });
          const d = (await acc.json()) as { sequence?: unknown };
          if (typeof d.sequence !== "string" || !/^[0-9]{1,20}$/.test(d.sequence)) return sendJson(res, 200, { attacks: [] });
          const key = await rivalKey(env);
          const listed = await readPublicRivals(fetchImpl as typeof fetch, rpc, viewer, BigInt(d.sequence), now(), key);
          const events = await fetchContractEvents((method, params) => rpc(fetchImpl as typeof fetch, method, params), GAME_CONTRACT);
          const attacks = attacksFromEvents(events ?? [], listed?.names ?? new Map(), viewer, listed);
          // Revenge rights come straight from the contract (current round, unexpired, consumed
          // rights removed), keyed by the same opaque rival ids as ?rivals=1. No addresses leave the server.
          let revenges: PublicRevenge[] = [];
          if (listed && key) {
            const rows = await readPendingRevenges(rpc, fetchImpl as typeof fetch, viewer, BigInt(d.sequence), now());
            if (rows) revenges = await publicRevenges(rows, listed, viewer, key);
          }
          const activity = activityFromEvents(events ?? [], listed?.names ?? new Map(), viewer);
          // Cooldowns reuse the same events. A failure here must not hide the activity feed.
          let cooldowns: PublicAttackCooldown[] = [];
          try {
            cooldowns = await publicAttackCooldowns(events ?? [], listed, viewer, key);
          } catch {
            cooldowns = [];
          }
          return sendJson(res, 200, {
            attacks, revenges, activity, cooldowns,
            serverNowMs: now(),
            roundId: listed?.roundId ?? null,
          });
        } catch {
          return sendJson(res, 200, { attacks: [] });
        }
      }
      const rivalsQ = req.query?.rivals ?? (req.url ? new URL(req.url, "http://localhost").searchParams.get("rivals") : null);
      if (rivalsQ === "1") {
        try {
          let viewer: string | null = session?.w ?? null;
          if (!viewer && config) {
            const sub = await readGoogleSession(req, env, now());
            if (sub) {
              const row = await loadCustodial(fetchImpl, config, sub);
              viewer = row?.public_key ?? null;
            }
          }
          if (!viewer) return sendJson(res, 200, { rivals: null });
          const rpc = async (_f: typeof fetch, method: string, params: unknown) => {
            if (method !== "simulateTransaction") return null;
            const res = await fetchImpl("https://soroban-testnet.stellar.org", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
            });
            if (!res.ok) return null;
            const data = (await res.json()) as { result?: Record<string, unknown> };
            return data.result ?? null;
          };
          const acc = await fetchImpl("https://horizon-testnet.stellar.org/accounts/" + viewer, { headers: { Accept: "application/json" } });
          if (!acc.ok) return sendJson(res, 200, { rivals: null });
          const d = (await acc.json()) as { sequence?: unknown };
          if (typeof d.sequence !== "string" || !/^[0-9]{1,20}$/.test(d.sequence)) return sendJson(res, 200, { rivals: null });
          const key = await rivalKey(env);
          if (!key) return sendJson(res, 200, { rivals: null });
          const listed = await readPublicRivals(fetchImpl as typeof fetch, rpc, viewer, BigInt(d.sequence), now(), key);
          if (!listed) return sendJson(res, 200, { rivals: null });
          const url = new URL(req.url ?? "/api/auth", "http://localhost");
          const only = req.query?.intel ?? (url.searchParams.has("intel") ? url.searchParams.get("intel") : undefined);
          if (only !== undefined && (typeof only !== "string" || !RIVAL_ID_RE.test(only))) {
            return sendJson(res, 404, { error: "That rival is no longer available. Refresh the Rivals list and choose again." });
          }
          try {
            const rivals = await attachLiveIntel(fetchImpl as typeof fetch, rpc, viewer, BigInt(d.sequence), now(), listed, key, only as string | undefined);
            return sendJson(res, 200, { rivals, round_end: listed.roundEnd, now: listed.now });
          } catch (e) {
            if (e instanceof RivalIntelUnavailable) return sendJson(res, 404, { error: "That rival is no longer available. Refresh the Rivals list and choose again." });
            throw e;
          }
        } catch {
          return sendJson(res, 200, { rivals: null });
        }
      }
      const live = req.query?.live ?? (req.url ? new URL(req.url, "http://localhost").searchParams.get("live") : null);
      if (live === "1") {
        if (!session) return sendJson(res, 200, { hire_state: null });
        try {
          const rpc = async (_f: typeof fetch, method: string, params: unknown) => {
            const res = await fetchImpl("https://soroban-testnet.stellar.org", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
            });
            if (!res.ok) return null;
            const data = (await res.json()) as { result?: Record<string, unknown> };
            return data.result ?? null;
          };
          const acc = await fetchImpl("https://horizon-testnet.stellar.org/accounts/" + session.w, { headers: { Accept: "application/json" } });
          if (!acc.ok) return sendJson(res, 200, { hire_state: null });
          const d = (await acc.json()) as { sequence?: unknown };
          if (typeof d.sequence !== "string" || !/^[0-9]{1,20}$/.test(d.sequence)) return sendJson(res, 200, { hire_state: null });
          const state = await readHireState(fetchImpl as typeof fetch, rpc, session.w, BigInt(d.sequence), now(), "https://horizon-testnet.stellar.org");
          return sendJson(res, 200, { hire_state: state });
        } catch {
          return sendJson(res, 200, { hire_state: null });
        }
      }
      if (!session) return sendJson(res, 200, { configured: true, authenticated: false });
      const idKey = await deriveKey(env, "opaque-id-v1");
      try {
        const username = await usernameForWallet(fetchImpl, config, session.w);
        return sendJson(res, 200, {
          configured: true,
          authenticated: true,
          username,
          player_id: idKey ? await opaqueIdFor(idKey, session.w) : null,
          expires_at: new Date(session.exp * 1000).toISOString(),
        });
      } catch {
        return sendJson(res, 502, { configured: true, error: "Account service unavailable." });
      }
    }

    if (isCrossSiteWrite(req)) return sendJson(res, 403, { error: "Cross-site request blocked." });

    const parsed = parseJsonBody(req.body, MAX_BODY_BYTES);
    if (!parsed.ok) return sendJson(res, parsed.status, { error: parsed.error });
    const action = parsed.data.action;

    if (action === "logout") {
      res.setHeader("Set-Cookie", sessionCookieHeader("", 0));
      return sendJson(res, 200, { ok: true });
    }

    if (action !== "nonce" && action !== "verify") {
      return sendJson(res, 400, { error: "Unknown action." });
    }

    const rate = limiter.check(
      "auth:" + action + ":" + ip,
      action === "nonce" ? NONCE_LIMIT_PER_MIN : VERIFY_LIMIT_PER_MIN,
      WINDOW_MS,
      now()
    );
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSec));
      return sendJson(res, 429, { error: "Too many requests. Please slow down." });
    }

    const address = parsed.data.address;
    if (!decodeStellarPublicKey(address)) {
      return sendJson(res, 400, { error: "address must be a valid public Stellar address (G...)." });
    }
    const wallet = address as string;

    if (!config) return sendJson(res, 200, { configured: false, mode: "local" });

    if (action === "nonce") {
      const nonce = randomToken(24);
      const expiresAtIso = new Date(now() + NONCE_TTL_MS).toISOString();
      const message = buildSignInMessage(wallet, nonce, expiresAtIso);
      try {
        const ins = await sbInsert(fetchImpl, config, "me_auth_nonces", {
          nonce_hash: await sha256Hex(nonce),
          wallet_address: wallet,
          message,
          expires_at: expiresAtIso,
        });
        if (!ins.ok) return sendJson(res, 502, { configured: true, error: "Could not issue a sign-in challenge." });
        return sendJson(res, 200, { configured: true, nonce, message, expires_at: expiresAtIso });
      } catch {
        return sendJson(res, 502, { configured: true, error: "Account service unavailable." });
      }
    }

    // verify
    const nonce = parsed.data.nonce;
    if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(nonce)) {
      return sendJson(res, 400, { error: "Invalid nonce." });
    }
    const signature = parsed.data.signature;
    if (typeof signature !== "string" || signature.length > 100) {
      return sendJson(res, 400, { error: "Invalid signature." });
    }

    try {
      const hash = await sha256Hex(nonce);
      const rows = await sbSelect(
        fetchImpl,
        config,
        "me_auth_nonces",
        "select=nonce_hash,wallet_address,message,expires_at,used_at&nonce_hash=eq." + hash + "&limit=1"
      );
      const row = rows[0] as Record<string, unknown> | undefined;
      const invalid = () => sendJson(res, 401, { error: "Sign-in challenge is invalid, expired, or already used." });
      if (!row || row.wallet_address !== wallet || typeof row.message !== "string") return invalid();
      const expMs = typeof row.expires_at === "string" ? Date.parse(row.expires_at) : NaN;
      if (Number.isNaN(expMs) || expMs <= now() || row.used_at) return invalid();

      if (!(await verifySep53Signature(wallet, row.message, signature))) {
        return sendJson(res, 401, { error: "Signature verification failed." });
      }

      // Single-use: atomically mark used only if still unused and unexpired.
      const nowIso = new Date(now()).toISOString();
      const consumed = await sbPatchReturning(
        fetchImpl,
        config,
        "me_auth_nonces",
        "nonce_hash=eq." + hash + "&used_at=is.null&expires_at=gt." + encodeURIComponent(nowIso),
        { used_at: nowIso }
      );
      if (consumed.length !== 1) return invalid();

      const key = await deriveKey(env, "session-v1");
      const idKey = await deriveKey(env, "opaque-id-v1");
      if (!key || !idKey) return sendJson(res, 503, { error: "Sessions are not configured." });
      const token = await issueSessionToken(key, wallet, now());
      // Wallet OR Google, never both: a successful wallet sign-in ends any Google session.
      res.setHeader("Set-Cookie", [
        sessionCookieHeader(token, SESSION_TTL_SEC),
        googleCookieHeader("", 0),
      ]);
      const username = await usernameForWallet(fetchImpl, config, wallet);
      return sendJson(res, 200, {
        configured: true,
        authenticated: true,
        username,
        player_id: await opaqueIdFor(idKey, wallet),
      });
    } catch {
      return sendJson(res, 502, { configured: true, error: "Account service unavailable." });
    }
  };
}

export default createAuthHandler();
