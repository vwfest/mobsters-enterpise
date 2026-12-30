import {
  applySecurityHeaders,
  createRateLimiter,
  getClientIp,
  getSupabaseConfig,
  parseJsonBody,
  readQueryParam,
  sendJson,
  validateEnterpriseName,
  validateId,
  validateNetworkMode,
  validateRankTier,
  type ApiRequest,
  type ApiResponse,
  type HandlerDeps,
} from "./_lib/supabase.js";
import {
  deriveKey,
  isCrossSiteWrite,
  opaqueIdFor,
  readAuthEnv,
  readSession,
  scrubAddresses,
  type AuthEnv,
} from "./_lib/auth.js";
import { loadUsernames, sbSelect, usernameForWallet } from "./_lib/store.js";
import { readGoogleSession } from "./_lib/googleJwt.js";

export interface PresenceDeps extends Omit<HandlerDeps, "env"> {
  env?: () => AuthEnv;
}

const MAX_BODY_BYTES = 4096;
const READ_LIMIT_PER_MIN = 180;
const WRITE_LIMIT_PER_MIN = 60;
const WINDOW_MS = 60_000;

export interface PresenceRecord {
  player_id: string;
  enterprise_name: string;
  username?: string | null;
  rank_tier: number;
  network_mode: "testnet" | "sandbox";
  last_seen_at: string;
}

const defaultRateLimiter = createRateLimiter();

/** Strictly projects only public Fog-of-War-safe presence fields. */
export function sanitizePresenceRow(raw: unknown): PresenceRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = validateId(row.player_id, "player_id");
  const name = validateEnterpriseName(row.enterprise_name, "enterprise_name");
  const tier = validateRankTier(row.rank_tier, "rank_tier");
  const mode = validateNetworkMode(row.network_mode);
  if (!id.ok || !name.ok || !tier.ok || !mode.ok) return null;
  const seen = typeof row.last_seen_at === "string" ? row.last_seen_at : "";
  if (!seen || Number.isNaN(Date.parse(seen))) return null;
  return {
    player_id: id.value,
    enterprise_name: name.value,
    rank_tier: tier.value,
    network_mode: mode.value,
    last_seen_at: seen,
  };
}

export function createPresenceHandler(deps: PresenceDeps = {}) {
  const getEnv = deps.env ?? readAuthEnv;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const now = deps.now ?? Date.now;
  const limiter = deps.rateLimiter ?? defaultRateLimiter;

  return async function presenceHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
    applySecurityHeaders(req, res);
    const method = (req.method ?? "GET").toUpperCase();

    if (method === "OPTIONS") {
      sendJson(res, 204, {});
      return;
    }

    if (method !== "GET" && method !== "POST") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      sendJson(res, 405, { error: "Method not allowed." });
      return;
    }

    const ip = getClientIp(req);
    const limit = method === "POST" ? WRITE_LIMIT_PER_MIN : READ_LIMIT_PER_MIN;
    const rate = limiter.check(`presence:${method}:${ip}`, limit, WINDOW_MS, now());
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSec));
      sendJson(res, 429, { error: "Too many requests. Please slow down." });
      return;
    }

    const config = getSupabaseConfig(getEnv());

    if (method === "GET") {
      const modeFilter = readQueryParam(req, "network_mode");
      if (modeFilter !== undefined && modeFilter !== "testnet" && modeFilter !== "sandbox") {
        sendJson(res, 400, { error: "network_mode query must be 'testnet' or 'sandbox'." });
        return;
      }

      if (!config) {
        sendJson(res, 200, { configured: false, mode: "local", players: [] });
        return;
      }

      const params = new URLSearchParams({
        select: "player_id,enterprise_name,rank_tier,network_mode,last_seen_at",
        order: "last_seen_at.desc",
        limit: "100",
      });
      if (modeFilter) {
        params.set("network_mode", `eq.${modeFilter}`);
      }

      try {
        const upstream = await fetchImpl(`${config.url}/rest/v1/me_presence?${params.toString()}`, {
          method: "GET",
          headers: {
            apikey: config.serviceKey,
            Authorization: `Bearer ${config.serviceKey}`,
            Accept: "application/json",
          },
        });

        if (!upstream.ok) {
          sendJson(res, 502, { configured: true, mode: "error", error: "Upstream presence query failed." });
          return;
        }

        const rows = (await upstream.json()) as unknown;
        const base: PresenceRecord[] = Array.isArray(rows)
          ? rows.map(sanitizePresenceRow).filter((r): r is PresenceRecord => r !== null)
          : [];

        // Never expose raw wallet addresses: map every stored id to a keyed opaque id
        // and show the claimed username when there is one.
        const idKey = await deriveKey(getEnv(), "opaque-id-v1");
        const names = new Map<string, string>();
        for (const u of await loadUsernames(fetchImpl, config)) names.set(u.wallet_address, u.username);
        const players: PresenceRecord[] = [];
        for (const r of base) {
          const username = names.get(r.player_id) ?? null;
          const shown = username ?? scrubAddresses(r.enterprise_name);
          players.push({
            ...r,
            player_id: idKey ? await opaqueIdFor(idKey, r.player_id) : "p_unavailable",
            enterprise_name: shown.trim() || "Syndicate",
            username,
          });
        }

        sendJson(res, 200, { configured: true, mode: "live", players });
      } catch {
        sendJson(res, 502, { configured: true, mode: "error", error: "Presence service unavailable." });
      }
      return;
    }

    // POST /api/presence
    const parsed = parseJsonBody(req.body, MAX_BODY_BYTES);
    if (!parsed.ok) {
      sendJson(res, parsed.status, { error: parsed.error });
      return;
    }

    const id = validateId(parsed.data.player_id, "player_id");
    if (!id.ok) {
      sendJson(res, 400, { error: id.error });
      return;
    }
    const name = validateEnterpriseName(parsed.data.enterprise_name, "enterprise_name");
    if (!name.ok) {
      sendJson(res, 400, { error: name.error });
      return;
    }
    const tier = validateRankTier(parsed.data.rank_tier, "rank_tier");
    if (!tier.ok) {
      sendJson(res, 400, { error: tier.error });
      return;
    }
    const mode = validateNetworkMode(parsed.data.network_mode ?? "sandbox");
    if (!mode.ok) {
      sendJson(res, 400, { error: mode.error });
      return;
    }

    const record: PresenceRecord = {
      player_id: id.value,
      enterprise_name: name.value,
      rank_tier: tier.value,
      network_mode: mode.value,
      last_seen_at: new Date(now()).toISOString(),
    };

    if (!config) {
      // No live database: still refuse anonymous game actions.
      const anonWallet = await readSession(req, getEnv(), now());
      const anonGoogle = anonWallet ? null : await readGoogleSession(req, getEnv(), now());
      if (!anonWallet && !anonGoogle) {
        sendJson(res, 401, { error: "Sign in with your wallet or Google to play." });
        return;
      }
    }
    if (config) {
      if (isCrossSiteWrite(req)) {
        sendJson(res, 403, { error: "Cross-site request blocked." });
        return;
      }
      const session = await readSession(req, getEnv(), now());
      const googleSub = session ? null : await readGoogleSession(req, getEnv(), now());
      if (!session && !googleSub) {
        sendJson(res, 401, { error: "Sign in with your wallet to appear in Live Sync." });
        return;
      }
      let username: string | null;
      try {
        if (session) {
          username = await usernameForWallet(fetchImpl, config, session.w);
        } else {
          const grows = await sbSelect(fetchImpl, config, "me_usernames", "select=username&google_user_id=eq." + encodeURIComponent(googleSub!) + "&limit=1");
          const g = grows[0] as Record<string, unknown> | undefined;
          username = g && typeof g.username === "string" ? g.username : null;
        }
      } catch {
        sendJson(res, 502, { configured: true, mode: "error", error: "Presence service unavailable." });
        return;
      }
      if (!username) {
        sendJson(res, 403, { error: "Choose a username before playing live.", needs_username: true });
        return;
      }
      // Identity comes from the verified session, never from the request body.
      record.player_id = session ? session.w : "google:" + googleSub;
      record.enterprise_name = username;
    }

    if (!config) {
      sendJson(res, 200, { configured: false, mode: "local", synced: false, player: record });
      return;
    }

    try {
      const upstream = await fetchImpl(`${config.url}/rest/v1/me_presence?on_conflict=player_id`, {
        method: "POST",
        headers: {
          apikey: config.serviceKey,
          Authorization: `Bearer ${config.serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=representation",
        },
        body: JSON.stringify(record),
      });

      if (!upstream.ok) {
        sendJson(res, 502, { configured: true, mode: "error", error: "Upstream presence upsert failed." });
        return;
      }

      const idKey = await deriveKey(getEnv(), "opaque-id-v1");
      sendJson(res, 200, {
        configured: true,
        mode: "live",
        synced: true,
        player: { ...record, player_id: idKey ? await opaqueIdFor(idKey, record.player_id) : "p_unavailable" },
      });
    } catch {
      sendJson(res, 502, { configured: true, mode: "error", error: "Presence service unavailable." });
    }
  };
}

export default createPresenceHandler();
