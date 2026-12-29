import {
  ALLOWED_METHODS,
  ALLOWED_OUTCOMES,
  TX_HASH_REGEX,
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
  validateLosses,
  validateNetworkMode,
  validateRankTier,
  type ApiRequest,
  type ApiResponse,
  type HandlerDeps,
} from "./_lib/supabase.js";

const MAX_BODY_BYTES = 12_288;
const READ_LIMIT_PER_MIN = 180;
const WRITE_LIMIT_PER_MIN = 40;
const WINDOW_MS = 60_000;
const FUTURE_SKEW_MS = 60_000;

export interface AttackRecord {
  id: string;
  occurred_at: string;
  attacker_id: string;
  attacker_name: string;
  attacker_tier: number;
  defender_id: string;
  defender_name: string;
  defender_tier: number;
  method: "hack" | "invade" | "driveby";
  outcome: "attacker_won" | "defender_held";
  usdc_looted_stroops: number;
  attacker_losses: { hitmen: number; thugs: number; bodyguards: number };
  defender_losses: { hitmen: number; thugs: number; bodyguards: number };
  network_mode: "testnet" | "sandbox";
  tx_hash: string | null;
}

const defaultRateLimiter = createRateLimiter();

function parseNonNegStroops(value: unknown): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
      return { ok: false, error: "usdc_looted_stroops must be a non-negative integer." };
    }
    return { ok: true, value };
  }
  if (typeof value === "string" && /^[0-9]{1,16}$/.test(value)) {
    const n = Number(value);
    if (Number.isSafeInteger(n) && n >= 0) return { ok: true, value: n };
  }
  return { ok: false, error: "usdc_looted_stroops must be a non-negative integer." };
}

function parseOccurredAt(value: unknown, nowMs: number): { ok: true; value: string } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: new Date(nowMs).toISOString() };
  }
  if (typeof value !== "string") {
    return { ok: false, error: "occurred_at must be an ISO timestamp string." };
  }
  const parsedMs = Date.parse(value);
  if (Number.isNaN(parsedMs) || parsedMs < 1_700_000_000_000) {
    return { ok: false, error: "occurred_at is not a valid timestamp." };
  }
  const clamped = parsedMs > nowMs + FUTURE_SKEW_MS ? nowMs : parsedMs;
  return { ok: true, value: new Date(clamped).toISOString() };
}

function parseTxHash(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  if (typeof value !== "string" || !TX_HASH_REGEX.test(value)) {
    return { ok: false, error: "tx_hash must be a 64-character hexadecimal hash." };
  }
  return { ok: true, value: value.toLowerCase() };
}

export function sanitizeAttackRow(raw: unknown): AttackRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = validateId(r.id, "id");
  const attackerId = validateId(r.attacker_id, "attacker_id");
  const defenderId = validateId(r.defender_id, "defender_id");
  const attackerName = validateEnterpriseName(r.attacker_name, "attacker_name");
  const defenderName = validateEnterpriseName(r.defender_name, "defender_name");
  const attackerTier = validateRankTier(r.attacker_tier, "attacker_tier");
  const defenderTier = validateRankTier(r.defender_tier, "defender_tier");
  const mode = validateNetworkMode(r.network_mode);
  const stroops = parseNonNegStroops(r.usdc_looted_stroops);
  const aLosses = validateLosses(r.attacker_losses, "attacker_losses");
  const dLosses = validateLosses(r.defender_losses, "defender_losses");
  const txHash = parseTxHash(r.tx_hash);

  if (
    !id.ok ||
    !attackerId.ok ||
    !defenderId.ok ||
    attackerId.value === defenderId.value ||
    !attackerName.ok ||
    !defenderName.ok ||
    !attackerTier.ok ||
    !defenderTier.ok ||
    !mode.ok ||
    !stroops.ok ||
    !aLosses.ok ||
    !dLosses.ok ||
    !txHash.ok
  ) {
    return null;
  }
  if (typeof r.method !== "string" || !ALLOWED_METHODS.has(r.method)) return null;
  if (typeof r.outcome !== "string" || !ALLOWED_OUTCOMES.has(r.outcome)) return null;
  const occurred = typeof r.occurred_at === "string" ? r.occurred_at : "";
  if (!occurred || Number.isNaN(Date.parse(occurred))) return null;

  return {
    id: id.value,
    occurred_at: occurred,
    attacker_id: attackerId.value,
    attacker_name: attackerName.value,
    attacker_tier: attackerTier.value,
    defender_id: defenderId.value,
    defender_name: defenderName.value,
    defender_tier: defenderTier.value,
    method: r.method as AttackRecord["method"],
    outcome: r.outcome as AttackRecord["outcome"],
    usdc_looted_stroops: stroops.value,
    attacker_losses: aLosses.value,
    defender_losses: dLosses.value,
    network_mode: mode.value,
    tx_hash: txHash.value,
  };
}

export function createAttacksHandler(deps: HandlerDeps = {}) {
  const getEnv = deps.env ?? readEnv;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const now = deps.now ?? Date.now;
  const limiter = deps.rateLimiter ?? defaultRateLimiter;

  return async function attacksHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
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
    const rate = limiter.check(`attacks:${method}:${ip}`, limit, WINDOW_MS, now());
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
        sendJson(res, 200, { configured: false, mode: "local", attacks: [] });
        return;
      }

      const params = new URLSearchParams({
        select:
          "id,occurred_at,attacker_id,attacker_name,attacker_tier,defender_id,defender_name,defender_tier,method,outcome,usdc_looted_stroops,attacker_losses,defender_losses,network_mode,tx_hash",
        order: "occurred_at.desc",
        limit: "100",
      });
      if (modeFilter) {
        params.set("network_mode", `eq.${modeFilter}`);
      }

      try {
        const upstream = await fetchImpl(`${config.url}/rest/v1/me_attacks?${params.toString()}`, {
          method: "GET",
          headers: {
            apikey: config.serviceKey,
            Authorization: `Bearer ${config.serviceKey}`,
            Accept: "application/json",
          },
        });

        if (!upstream.ok) {
          sendJson(res, 502, { configured: true, mode: "error", error: "Upstream attacks query failed." });
          return;
        }

        const rows = (await upstream.json()) as unknown;
        const attacks: AttackRecord[] = Array.isArray(rows)
          ? rows.map(sanitizeAttackRow).filter((r): r is AttackRecord => r !== null)
          : [];

        sendJson(res, 200, { configured: true, mode: "live", attacks });
      } catch {
        sendJson(res, 502, { configured: true, mode: "error", error: "Attacks service unavailable." });
      }
      return;
    }

    // POST /api/attacks
    const parsed = parseJsonBody(req.body, MAX_BODY_BYTES);
    if (!parsed.ok) {
      sendJson(res, parsed.status, { error: parsed.error });
      return;
    }
    const body = parsed.data;

    const id = validateId(body.id, "id");
    if (!id.ok) return sendJson(res, 400, { error: id.error });

    const attackerId = validateId(body.attacker_id, "attacker_id");
    if (!attackerId.ok) return sendJson(res, 400, { error: attackerId.error });

    const defenderId = validateId(body.defender_id, "defender_id");
    if (!defenderId.ok) return sendJson(res, 400, { error: defenderId.error });

    if (attackerId.value === defenderId.value) {
      return sendJson(res, 400, { error: "attacker_id and defender_id must differ." });
    }

    const attackerName = validateEnterpriseName(body.attacker_name, "attacker_name");
    if (!attackerName.ok) return sendJson(res, 400, { error: attackerName.error });

    const defenderName = validateEnterpriseName(body.defender_name, "defender_name");
    if (!defenderName.ok) return sendJson(res, 400, { error: defenderName.error });

    const attackerTier = validateRankTier(body.attacker_tier, "attacker_tier");
    if (!attackerTier.ok) return sendJson(res, 400, { error: attackerTier.error });

    const defenderTier = validateRankTier(body.defender_tier, "defender_tier");
    if (!defenderTier.ok) return sendJson(res, 400, { error: defenderTier.error });

    if (typeof body.method !== "string" || !ALLOWED_METHODS.has(body.method)) {
      return sendJson(res, 400, { error: "method must be 'hack', 'invade', or 'driveby'." });
    }

    if (typeof body.outcome !== "string" || !ALLOWED_OUTCOMES.has(body.outcome)) {
      return sendJson(res, 400, { error: "outcome must be 'attacker_won' or 'defender_held'." });
    }

    const stroops = parseNonNegStroops(body.usdc_looted_stroops);
    if (!stroops.ok) return sendJson(res, 400, { error: stroops.error });

    const aLosses = validateLosses(body.attacker_losses ?? {}, "attacker_losses");
    if (!aLosses.ok) return sendJson(res, 400, { error: aLosses.error });

    const dLosses = validateLosses(body.defender_losses ?? {}, "defender_losses");
    if (!dLosses.ok) return sendJson(res, 400, { error: dLosses.error });

    const mode = validateNetworkMode(body.network_mode ?? "sandbox");
    if (!mode.ok) return sendJson(res, 400, { error: mode.error });

    const txHash = parseTxHash(body.tx_hash);
    if (!txHash.ok) return sendJson(res, 400, { error: txHash.error });

    const occurredAt = parseOccurredAt(body.occurred_at, now());
    if (!occurredAt.ok) return sendJson(res, 400, { error: occurredAt.error });

    const record: AttackRecord = {
      id: id.value,
      occurred_at: occurredAt.value,
      attacker_id: attackerId.value,
      attacker_name: attackerName.value,
      attacker_tier: attackerTier.value,
      defender_id: defenderId.value,
      defender_name: defenderName.value,
      defender_tier: defenderTier.value,
      method: body.method as AttackRecord["method"],
      outcome: body.outcome as AttackRecord["outcome"],
      usdc_looted_stroops: stroops.value,
      attacker_losses: aLosses.value,
      defender_losses: dLosses.value,
      network_mode: mode.value,
      tx_hash: txHash.value,
    };

    if (!config) {
      sendJson(res, 200, { configured: false, mode: "local", synced: false, attack: record });
      return;
    }

    try {
      const upstream = await fetchImpl(`${config.url}/rest/v1/me_attacks?on_conflict=id`, {
        method: "POST",
        headers: {
          apikey: config.serviceKey,
          Authorization: `Bearer ${config.serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=ignore-duplicates,return=representation",
        },
        body: JSON.stringify(record),
      });

      if (!upstream.ok) {
        sendJson(res, 502, { configured: true, mode: "error", error: "Upstream attack insert failed." });
        return;
      }

      sendJson(res, 200, { configured: true, mode: "live", synced: true, attack: record });
    } catch {
      sendJson(res, 502, { configured: true, mode: "error", error: "Attacks service unavailable." });
    }
  };
}

export default createAttacksHandler();
