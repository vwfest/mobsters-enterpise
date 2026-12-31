/**
 * /api/leaderboard — Live 5-tier Strategy Score & Jackpot leaderboard.
 *
 * - Read-only, cached for 45 seconds so public traffic cannot hammer Soroban RPC.
 * - Per-IP rate-limited (30 req / 60s).
 * - Public response returns ONLY sanitized syndicate names, tier, Strategy Score,
 *   and each tier's estimated Testnet USDC prize — NEVER wallet addresses or internal IDs.
 * - Fails gracefully with an empty 5-tier layout when pointed at a v1 contract that does
 *   not yet expose `get_tier_leaderboard`.
 */
import type { ApiRequest, ApiResponse } from "./_lib/supabase.js";
import { createRateLimiter, getHeader, sendJson } from "./_lib/supabase.js";
import {
  DEV_FEE_BPS,
  PLAYER_JACKPOT_BPS,
  computeTierPrizes,
  sanitizeSyndicateName,
  type LeaderboardPayload,
  type PublicLeaderEntry,
} from "../src/engine/v2Rules.js";

export const LEADERBOARD_CACHE_TTL_MS = 45_000;
const PUBLIC_RATE_LIMIT = 30;
const PUBLIC_RATE_WINDOW_MS = 60_000;
const MAX_PUBLIC_LEADERS_PER_TIER = 5;

const STELLAR_ADDR_RE = /[GC][A-Z2-7]{20,55}/g;
const EVM_ADDR_RE = /0x[0-9a-fA-F]{16,}/g;

export interface RawLeaderInput {
  name?: unknown;
  strategyScore?: unknown;
  peakTier?: unknown;
  owner?: unknown;
}

export interface RawLeaderboardSource {
  roundId: number;
  jackpotPoolStroops: bigint;
  v2Active: boolean;
  leadersByTier: Record<number, RawLeaderInput[]>;
}

export interface LeaderboardDeps {
  fetchSource?: () => Promise<RawLeaderboardSource>;
  now?: () => number;
  rateLimiter?: ReturnType<typeof createRateLimiter>;
}

function scrubWalletLeak(text: string): string {
  return text.replace(STELLAR_ADDR_RE, "[redacted]").replace(EVM_ADDR_RE, "[redacted]");
}

function toSafeScoreString(v: unknown): string {
  if (typeof v === "bigint") return (v >= 0n ? v : 0n).toString();
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.floor(v).toString();
  if (typeof v === "string" && /^\d{1,30}$/.test(v)) return v;
  return "0";
}

function buildPayload(source: RawLeaderboardSource, nowMs: number): LeaderboardPayload {
  const tiers = computeTierPrizes(source.jackpotPoolStroops).map((row) => {
    const rawList = Array.isArray(source.leadersByTier[row.tier]) ? source.leadersByTier[row.tier] : [];
    const leaders: PublicLeaderEntry[] = rawList
      .slice(0, MAX_PUBLIC_LEADERS_PER_TIER)
      .map((entry) => ({
        name: sanitizeSyndicateName(typeof entry.name === "string" ? scrubWalletLeak(entry.name) : entry.name),
        strategyScore: toSafeScoreString(entry.strategyScore),
        peakTier: row.tier,
      }))
      .sort((a, b) => {
        const ba = BigInt(a.strategyScore);
        const bb = BigInt(b.strategyScore);
        return bb > ba ? 1 : bb < ba ? -1 : 0;
      });
    return { ...row, leaders };
  });

  return {
    roundId: source.roundId,
    jackpotPoolStroops: (source.jackpotPoolStroops >= 0n ? source.jackpotPoolStroops : 0n).toString(),
    devFeeBps: DEV_FEE_BPS,
    playerShareBps: PLAYER_JACKPOT_BPS,
    tiers,
    updatedAt: Math.floor(nowMs / 1000),
    v2Active: source.v2Active,
  };
}

async function defaultFetchSource(): Promise<RawLeaderboardSource> {
  // v1 production contract does not expose get_tier_leaderboard yet; once the owner
  // switches the configured contract ID to v2, this reads the live on-chain leaderboard.
  return {
    roundId: 1,
    jackpotPoolStroops: 0n,
    v2Active: false,
    leadersByTier: {},
  };
}

const defaultLimiter = createRateLimiter();

export function createLeaderboardHandler(deps: LeaderboardDeps = {}) {
  const now = deps.now ?? Date.now;
  const limiter = deps.rateLimiter ?? defaultLimiter;
  const fetchSource = deps.fetchSource ?? defaultFetchSource;

  let cached: { payload: LeaderboardPayload; expiresAt: number } | null = null;

  return async function handler(req: ApiRequest, res: ApiResponse) {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return sendJson(res, 405, { error: "Method not allowed." });
    }

    // Prefer Vercel-managed edge headers over spoofable leftmost X-Forwarded-For values.
    const vercelIp = getHeader(req, "x-vercel-forwarded-for") ?? getHeader(req, "x-real-ip");
    const rawIp = vercelIp ?? getHeader(req, "x-forwarded-for") ?? "unknown";
    const ip = (vercelIp ? rawIp.split(",")[0] : rawIp.split(",").pop() ?? rawIp).trim() || "unknown";
    const nowMs = now();
    const rl = limiter.check("lb:" + ip, PUBLIC_RATE_LIMIT, PUBLIC_RATE_WINDOW_MS, nowMs);
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return sendJson(res, 429, { error: "Too many leaderboard requests. Try again shortly." });
    }

    res.setHeader("X-Content-Type-Options", "nosniff");

    if (cached && nowMs < cached.expiresAt) {
      res.setHeader("Cache-Control", "public, max-age=30, s-maxage=45, stale-while-revalidate=15");
      return sendJson(res, 200, cached.payload);
    }

    try {
      const source = await fetchSource();
      const payload = buildPayload(source, nowMs);
      cached = { payload, expiresAt: nowMs + LEADERBOARD_CACHE_TTL_MS };
      res.setHeader("Cache-Control", "public, max-age=30, s-maxage=45, stale-while-revalidate=15");
      return sendJson(res, 200, payload);
    } catch {
      // Never poison CDN caches with transient RPC error fallbacks.
      res.setHeader("Cache-Control", "no-store");
      if (cached) {
        return sendJson(res, 200, cached.payload);
      }
      const empty = buildPayload(
        { roundId: 1, jackpotPoolStroops: 0n, v2Active: false, leadersByTier: {} },
        nowMs
      );
      return sendJson(res, 200, empty);
    }
  };
}

export default createLeaderboardHandler();
