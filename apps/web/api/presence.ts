import {
  applySecurityHeaders,
  createRateLimiter,
  getClientIp,
  getSupabaseConfig,
  parseJsonBody,
  readEnv,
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

const MAX_BODY_BYTES = 4096;
const READ_LIMIT_PER_MIN = 180;
const WRITE_LIMIT_PER_MIN = 60;
const WINDOW_MS = 60_000;

export interface PresenceRecord {
  player_id: string;
  enterprise_name: string;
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

export function createPresenceHandler(deps: HandlerDeps = {}) {
  const getEnv = deps.env ?? readEnv;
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
        const players: PresenceRecord[] = Array.isArray(rows)
          ? rows.map(sanitizePresenceRow).filter((r): r is PresenceRecord => r !== null)
          : [];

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

      sendJson(res, 200, { configured: true, mode: "live", synced: true, player: record });
    } catch {
      sendJson(res, 502, { configured: true, mode: "error", error: "Presence service unavailable." });
    }
  };
}

export default createPresenceHandler();
