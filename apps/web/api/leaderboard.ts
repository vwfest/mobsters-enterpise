/**
 * /api/leaderboard — Live 5-tier Strategy Score & Jackpot leaderboard.
 *
 * - Read-only, cached for 45 seconds per contract ID so public traffic cannot hammer Soroban RPC.
 * - Per-IP rate-limited (30 req / 60s).
 * - Public response returns ONLY sanitized syndicate names, tier, Strategy Score,
 *   and each tier's estimated Testnet USDC prize — NEVER wallet addresses or internal IDs.
 * - Fails gracefully with an empty 5-tier layout when pointed at a v1 contract that does
 *   not yet expose `get_tier_leaderboard`.
 */
import type { ApiRequest, ApiResponse } from "./_lib/supabase.js";
import { createRateLimiter, getHeader, sendJson } from "./_lib/supabase.js";
const DEV_FEE_BPS = 1000;
const PLAYER_JACKPOT_BPS = 9000;
const BPS_DENOMINATOR = 10_000n;
const TIER_WEIGHTS_BPS: readonly { tier: number; label: string; weightBps: number; weightPct: number }[] = [
  { tier: 5, label: "Tier 5 · Don", weightBps: 3500, weightPct: 35 },
  { tier: 4, label: "Tier 4 · Underboss", weightBps: 2500, weightPct: 25 },
  { tier: 3, label: "Tier 3 · Capo", weightBps: 1800, weightPct: 18 },
  { tier: 2, label: "Tier 2 · Enforcer", weightBps: 1200, weightPct: 12 },
  { tier: 1, label: "Tier 1 · Street Runner", weightBps: 1000, weightPct: 10 },
];

export interface PublicLeaderEntry {
  name: string;
  strategyScore: string;
  peakTier: number;
}

export interface TierLeaderboardRow {
  tier: number;
  label: string;
  weightBps: number;
  weightPct: number;
  estimatedPrizeStroops: string;
  leaders: PublicLeaderEntry[];
}

export interface LeaderboardPayload {
  roundId: number;
  jackpotPoolStroops: string;
  devFeeBps: number;
  playerShareBps: number;
  tiers: TierLeaderboardRow[];
  updatedAt: number;
  v2Active: boolean;
}

function computeTierPrizes(jackpotPoolStroops: bigint): { tier: number; label: string; weightBps: number; weightPct: number; estimatedPrizeStroops: string }[] {
  const safePool = jackpotPoolStroops > 0n ? jackpotPoolStroops : 0n;
  const playerPool = (safePool * BigInt(PLAYER_JACKPOT_BPS)) / BPS_DENOMINATOR;
  return TIER_WEIGHTS_BPS.map(({ tier, label, weightBps, weightPct }) => ({
    tier,
    label,
    weightBps,
    weightPct,
    estimatedPrizeStroops: ((playerPool * BigInt(weightBps)) / BPS_DENOMINATOR).toString(),
  }));
}

function sanitizeSyndicateName(raw: unknown): string {
  if (typeof raw !== "string") return "Syndicate";
  const cleaned = raw.replace(/<[^>]*>/g, "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 32);
  return cleaned.length > 0 ? cleaned : "Syndicate";
}
import { buildInvokeTransaction, GAME_CONTRACT, TESTNET_PASSPHRASE } from "./_lib/txGuard.js";
import { decodeHireMap, decodeTierLeaderboard } from "./_lib/hireState.js";

export const LEADERBOARD_CACHE_TTL_MS = 45_000;
const PUBLIC_RATE_LIMIT = 30;
const PUBLIC_RATE_WINDOW_MS = 60_000;
const MAX_PUBLIC_LEADERS_PER_TIER = 5;
const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";
// Public Testnet distributor account used solely as a read-only simulation source (never signs).
const SIM_SOURCE_ACCOUNT = "GCPY5NNTTEMLFXJVAYIN76AGBSURLKB2EXFFR6AHTUNH6TWZXKNWOV4R";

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

async function simulateReadOnly(
  fetchImpl: typeof fetch,
  rpcUrl: string,
  fn: "get_config" | "get_tier_leaderboard",
  nowSec: number
): Promise<Record<string, unknown> | null> {
  const transaction = buildInvokeTransaction({
    sourcePublicKey: SIM_SOURCE_ACCOUNT,
    sequence: 0n,
    action: { fn, args: [] },
    networkPassphrase: TESTNET_PASSPHRASE,
    nowSec,
    maxTimeSec: nowSec + 60,
  });
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "simulateTransaction", params: { transaction } }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { result?: Record<string, unknown> };
  return json.result ?? null;
}

export async function fetchLiveLeaderboardSource(
  fetchImpl: typeof fetch = fetch,
  rpcUrl: string = DEFAULT_RPC_URL,
  nowMs: number = Date.now()
): Promise<RawLeaderboardSource> {
  const nowSec = Math.floor(nowMs / 1000);
  const [cfgSim, lbSim] = await Promise.all([
    simulateReadOnly(fetchImpl, rpcUrl, "get_config", nowSec),
    simulateReadOnly(fetchImpl, rpcUrl, "get_tier_leaderboard", nowSec),
  ]);

  if (!cfgSim || typeof cfgSim.error === "string" || !Array.isArray(cfgSim.results)) {
    throw new Error("get_config simulation failed");
  }
  const cfgFirst = cfgSim.results[0] as Record<string, unknown> | undefined;
  const cfgMap = decodeHireMap(cfgFirst?.xdr);
  if (!cfgMap) throw new Error("get_config decode failed");

  const roundIdRaw = cfgMap.get("round_id");
  const roundId = typeof roundIdRaw === "number" && roundIdRaw > 0 ? roundIdRaw : 1;
  const poolRaw = cfgMap.get("bounty_pool");
  const jackpotPoolStroops = typeof poolRaw === "bigint" && poolRaw >= 0n ? poolRaw : 0n;

  // v1 contracts do not expose get_tier_leaderboard; degrade gracefully to v2Active: false.
  if (!lbSim || typeof lbSim.error === "string" || !Array.isArray(lbSim.results)) {
    return { roundId, jackpotPoolStroops, v2Active: false, leadersByTier: {} };
  }
  const lbFirst = lbSim.results[0] as Record<string, unknown> | undefined;
  const decodedTiers = decodeTierLeaderboard(lbFirst?.xdr);
  if (!decodedTiers) {
    return { roundId, jackpotPoolStroops, v2Active: false, leadersByTier: {} };
  }

  const leadersByTier: Record<number, RawLeaderInput[]> = {};
  for (const tierView of decodedTiers) {
    leadersByTier[tierView.tier] = tierView.leaders.map((l) => ({
      name: l.name,
      strategyScore: l.strategyScore,
      peakTier: l.peakTier,
    }));
  }

  return {
    roundId,
    jackpotPoolStroops,
    v2Active: true,
    leadersByTier,
  };
}

async function defaultFetchSource(): Promise<RawLeaderboardSource> {
  return fetchLiveLeaderboardSource(fetch, DEFAULT_RPC_URL, Date.now());
}

const defaultLimiter = createRateLimiter();

export function createLeaderboardHandler(deps: LeaderboardDeps = {}) {
  const fetchSource = deps.fetchSource ?? defaultFetchSource;
  const now = deps.now ?? (() => Date.now());
  const limiter = deps.rateLimiter ?? defaultLimiter;
  const cacheByContract = new Map<string, { payload: LeaderboardPayload; expiresAt: number }>();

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

    const cached = cacheByContract.get(GAME_CONTRACT);
    if (cached && nowMs < cached.expiresAt) {
      res.setHeader("Cache-Control", "public, max-age=30, s-maxage=45, stale-while-revalidate=15");
      return sendJson(res, 200, cached.payload);
    }

    try {
      const source = await fetchSource();
      const payload = buildPayload(source, nowMs);
      cacheByContract.set(GAME_CONTRACT, { payload, expiresAt: nowMs + LEADERBOARD_CACHE_TTL_MS });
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
