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
import { sbSelect, usernameForWallet } from "./_lib/store.js";
import { readGoogleSession } from "./_lib/googleJwt.js";
import { GAME_CONTRACT } from "./_lib/txGuard.js";
import {
  decodePresenceId,
  encodePresenceId,
  hasConflictingContract,
  isCurrentPresenceTime,
  isRemovedPresence,
  parsePresenceTime,
  presencePrefix,
  PRESENCE_FUTURE_SKEW_MS,
  PRESENCE_TTL_MS,
} from "./_lib/presenceScope.js";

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
  if (parsePresenceTime(seen) === null || isRemovedPresence(row) || hasConflictingContract(row)) return null;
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
      const requestedContract = readQueryParam(req, "contract_id");
      if (requestedContract !== undefined && requestedContract !== GAME_CONTRACT) {
        sendJson(res, 409, { error: "The game contract has changed. Reload to continue." });
        return;
      }

      if (!config) {
        sendJson(res, 200, { configured: false, mode: "local", players: [] });
        return;
      }

      try {
        const nowMs = now();
        const prefix = await presencePrefix();
        const selected = new Map<string, { record: PresenceRecord; username: string; seen: number }>();
        const pageSize = 200;
        const maxPages = 5;

        // Filter in the database before limiting, so legacy rows cannot crowd out live players.
        for (let page = 0; page < maxPages && selected.size < 100; page++) {
          const params = new URLSearchParams({
            select: "player_id,enterprise_name,rank_tier,network_mode,last_seen_at",
            player_id: `like.${prefix}*`,
            order: "last_seen_at.desc,player_id.asc",
            limit: String(pageSize),
            offset: String(page * pageSize),
          });
          params.append("last_seen_at", `gt.${new Date(nowMs - PRESENCE_TTL_MS).toISOString()}`);
          params.append("last_seen_at", `lte.${new Date(nowMs + PRESENCE_FUTURE_SKEW_MS).toISOString()}`);
          if (modeFilter) params.set("network_mode", `eq.${modeFilter}`);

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
          if (!Array.isArray(rows)) throw new Error("Invalid presence response.");
          const candidates: { identity: string; record: PresenceRecord; seen: number }[] = [];
          for (const raw of rows) {
            const clean = sanitizePresenceRow(raw);
            if (!clean) continue;
            const identity = decodePresenceId(clean.player_id, prefix);
            const seen = parsePresenceTime(clean.last_seen_at);
            if (!identity || !isCurrentPresenceTime(seen, nowMs)) continue;
            if (modeFilter && clean.network_mode !== modeFilter) continue;
            candidates.push({ identity, record: clean, seen });
          }

          if (candidates.length > 0) {
            // Only profiles that still exist may appear. Deleted and retired profiles are absent
            // from me_usernames. Look up just the identities in this batch.
            const directory = new Map<string, { username: string; created: number | null }>();
            const wallets = [...new Set(candidates.filter((c) => !c.identity.startsWith("google:")).map((c) => c.identity))];
            const googles = [...new Set(candidates.filter((c) => c.identity.startsWith("google:")).map((c) => c.identity.slice(7)))];
            const lookups: Promise<unknown[]>[] = [];
            for (const [column, values] of [["wallet_address", wallets], ["google_user_id", googles]] as const) {
              for (let i = 0; i < values.length; i += 50) {
                const chunk = values.slice(i, i + 50);
                lookups.push(sbSelect(fetchImpl, config, "me_usernames",
                  "select=wallet_address,google_user_id,username,created_at&limit=1000&" +
                  column + "=in.(" + encodeURIComponent(chunk.join(",")) + ")"));
              }
            }
            for (const profiles of await Promise.all(lookups)) {
              for (const p of profiles) {
                if (!p || typeof p !== "object" || Array.isArray(p)) continue;
                const profile = p as Record<string, unknown>;
                if (isRemovedPresence(profile)) continue;
                if (typeof profile.username !== "string" || !/^[A-Za-z0-9_]{3,20}$/.test(profile.username)) continue;
                const created = profile.created_at === undefined || profile.created_at === null
                  ? null : parsePresenceTime(profile.created_at);
                if (profile.created_at != null && created === null) continue;
                const info = { username: profile.username, created };
                if (typeof profile.wallet_address === "string") directory.set(profile.wallet_address, info);
                if (typeof profile.google_user_id === "string") directory.set("google:" + profile.google_user_id, info);
              }
            }
            for (const c of candidates) {
              const profile = directory.get(c.identity);
              if (!profile) continue;
              // A recreated profile must not inherit a heartbeat from its deleted predecessor.
              if (profile.created !== null && c.seen < profile.created) continue;
              const previous = selected.get(c.identity);
              if (!previous || c.seen > previous.seen) {
                selected.set(c.identity, { record: c.record, username: profile.username, seen: c.seen });
              }
            }
          }
          if (rows.length < pageSize) break;
        }

        // Never expose raw wallet or Google ids: map the original identity to the same keyed
        // opaque id that the sign-in endpoints return, so viewers still recognise themselves.
        const idKey = await deriveKey(getEnv(), "opaque-id-v1");
        const players: PresenceRecord[] = [];
        // Linked wallet and Google sign-ins can represent the same username.
        const displayedNames = new Set<string>();
        const ordered = [...selected.entries()]
          .sort((x, y) => y[1].seen - x[1].seen || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
          .filter(([, item]) => {
            const key = (scrubAddresses(item.username).trim() || "Syndicate").normalize("NFKC").toLowerCase();
            if (displayedNames.has(key)) return false;
            displayedNames.add(key);
            return true;
          })
          .slice(0, 100);
        for (const [identity, item] of ordered) {
          const r = item.record;
          const username = scrubAddresses(item.username);
          players.push({
            player_id: idKey ? await opaqueIdFor(idKey, identity) : "p_unavailable",
            enterprise_name: username.trim() || "Syndicate",
            rank_tier: r.rank_tier,
            network_mode: r.network_mode,
            last_seen_at: new Date(Math.min(item.seen, nowMs)).toISOString(),
            username,
          });
        }

        sendJson(res, 200, {
          configured: true,
          mode: "live",
          contract_id: GAME_CONTRACT,
          server_time: new Date(nowMs).toISOString(),
          players,
        });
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

    if (parsed.data.contract_id !== undefined && parsed.data.contract_id !== GAME_CONTRACT) {
      sendJson(res, 409, { error: "The game contract has changed. Reload to continue." });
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
      const storedId = encodePresenceId(record.player_id, await presencePrefix());
      if (!storedId) {
        sendJson(res, 400, { error: "Invalid presence identity." });
        return;
      }
      const upstream = await fetchImpl(`${config.url}/rest/v1/me_presence?on_conflict=player_id`, {
        method: "POST",
        headers: {
          apikey: config.serviceKey,
          Authorization: `Bearer ${config.serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=representation",
        },
        body: JSON.stringify({ ...record, player_id: storedId }),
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
