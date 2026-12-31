export interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
  body?: unknown;
}

export interface ApiResponse {
  statusCode?: number;
  setHeader(name: string, value: string | string[]): void;
  status?(code: number): ApiResponse;
  json?(body: unknown): void;
  end?(chunk?: string): void;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SupabaseEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface HandlerDeps {
  env?: () => SupabaseEnv;
  fetchImpl?: FetchLike;
  now?: () => number;
  rateLimiter?: RateLimiter;
}

export const ID_REGEX = /^[A-Za-z0-9_-]{3,80}$/;
export const TX_HASH_REGEX = /^[0-9a-fA-F]{64}$/;
export const ALLOWED_NETWORK_MODES = new Set(["testnet", "sandbox"]);
export const ALLOWED_METHODS = new Set(["hack", "invade", "driveby"]);
export const ALLOWED_OUTCOMES = new Set(["attacker_won", "defender_held"]);
export const MAX_LOSSES_BYTES = 2048;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;
const HTML_ANGLE_RE = /[<>]/;
const ALLOWED_ORIGINS = new Set([
  "https://mobsters-enterprise.vercel.app",
  "https://mobsters-enterpise.vercel.app",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:4173",
]);

export function readEnv(): SupabaseEnv {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return {
    SUPABASE_URL: proc?.env?.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: proc?.env?.SUPABASE_SERVICE_ROLE_KEY,
  };
}

export function getSupabaseConfig(env: SupabaseEnv): { url: string; serviceKey: string } | null {
  const url = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  if (!url || !serviceKey) return null;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) return null;
  return { url, serviceKey };
}

export function getHeader(req: ApiRequest, name: string): string | undefined {
  const headers = req.headers;
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== target) continue;
    if (Array.isArray(v)) return v[0];
    return v;
  }
  return undefined;
}

export function getClientIp(req: ApiRequest): string {
  const xff = getHeader(req, "x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first && first.length <= 64) return first;
  }
  const realIp = getHeader(req, "x-real-ip")?.trim();
  if (realIp && realIp.length <= 64) return realIp;
  return "unknown";
}

export function applySecurityHeaders(req: ApiRequest, res: ApiResponse): void {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  const origin = getHeader(req, "origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
}

export function sendJson(res: ApiResponse, statusCode: number, payload: unknown): void {
  if (typeof res.status === "function" && typeof res.json === "function") {
    res.status(statusCode).json?.(payload);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(payload));
}

export function byteLengthUtf8(str: string): number {
  return new TextEncoder().encode(str).byteLength;
}

export function parseJsonBody(
  rawBody: unknown,
  maxBytes: number
): { ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string } {
  if (rawBody === undefined || rawBody === null) {
    return { ok: false, status: 400, error: "Request body is required." };
  }

  let parsed: unknown = rawBody;
  if (typeof rawBody === "string") {
    if (byteLengthUtf8(rawBody) > maxBytes) {
      return { ok: false, status: 413, error: "Payload exceeds maximum allowed size." };
    }
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return { ok: false, status: 400, error: "Malformed JSON body." };
    }
  } else if (rawBody instanceof Uint8Array) {
    if (rawBody.byteLength > maxBytes) {
      return { ok: false, status: 413, error: "Payload exceeds maximum allowed size." };
    }
    try {
      parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawBody));
    } catch {
      return { ok: false, status: 400, error: "Malformed JSON body." };
    }
  } else if (typeof rawBody === "object") {
    let serialized: string;
    try {
      serialized = JSON.stringify(rawBody);
    } catch {
      return { ok: false, status: 400, error: "Unserializable JSON body." };
    }
    if (byteLengthUtf8(serialized) > maxBytes) {
      return { ok: false, status: 413, error: "Payload exceeds maximum allowed size." };
    }
  } else {
    return { ok: false, status: 400, error: "Invalid request body." };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object." };
  }
  return { ok: true, data: parsed as Record<string, unknown> };
}

export function validateId(value: unknown, fieldName: string): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== "string" || !ID_REGEX.test(value)) {
    return {
      ok: false,
      error: `${fieldName} must be 3-80 characters matching [A-Za-z0-9_-].`,
    };
  }
  return { ok: true, value };
}

export function validateEnterpriseName(
  value: unknown,
  fieldName: string
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: `${fieldName} must be a string.` };
  }
  if (HTML_ANGLE_RE.test(value)) {
    return { ok: false, error: `${fieldName} cannot contain HTML angle brackets.` };
  }
  const cleaned = value.replace(CONTROL_CHARS_RE, "").trim();
  if (cleaned.length < 1 || cleaned.length > 48) {
    return { ok: false, error: `${fieldName} must be 1-48 visible characters.` };
  }
  return { ok: true, value: cleaned };
}

export function validateRankTier(
  value: unknown,
  fieldName: string
): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) {
    return { ok: false, error: `${fieldName} must be an integer between 1 and 5.` };
  }
  return { ok: true, value };
}

export function validateNetworkMode(
  value: unknown
): { ok: true; value: "testnet" | "sandbox" } | { ok: false; error: string } {
  if (typeof value !== "string" || !ALLOWED_NETWORK_MODES.has(value)) {
    return { ok: false, error: "network_mode must be 'testnet' or 'sandbox'." };
  }
  return { ok: true, value: value as "testnet" | "sandbox" };
}

export function validateLosses(
  value: unknown,
  fieldName: string
): { ok: true; value: { hitmen: number; thugs: number; bodyguards: number } } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: `${fieldName} must be a JSON object.` };
  }
  const obj = value as Record<string, unknown>;
  const serialized = JSON.stringify(obj);
  if (byteLengthUtf8(serialized) > MAX_LOSSES_BYTES) {
    return { ok: false, status: 400, error: `${fieldName} exceeds 2 KB limit.` } as {
      ok: false;
      error: string;
    };
  }
  const allowedKeys = new Set(["hitmen", "thugs", "bodyguards"]);
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      return { ok: false, error: `${fieldName} contains unsupported key '${key}'.` };
    }
  }
  const out = { hitmen: 0, thugs: 0, bodyguards: 0 };
  for (const unit of ["hitmen", "thugs", "bodyguards"] as const) {
    const raw = obj[unit];
    if (raw === undefined) continue;
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 1_000_000) {
      return {
        ok: false,
        error: `${fieldName}.${unit} must be an integer between 0 and 1,000,000.`,
      };
    }
    out[unit] = raw;
  }
  return { ok: true, value: out };
}

export interface RateLimiter {
  check(key: string, limit: number, windowMs: number, nowMs: number): { allowed: boolean; retryAfterSec: number };
}

export function createRateLimiter(maxBuckets = 2000): RateLimiter {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return {
    check(key: string, limit: number, windowMs: number, nowMs: number) {
      const existing = buckets.get(key);
      if (!existing || nowMs >= existing.resetAt) {
        if (buckets.size >= maxBuckets) {
          for (const [k, v] of buckets.entries()) {
            if (nowMs >= v.resetAt) buckets.delete(k);
            if (buckets.size < maxBuckets) break;
          }
          if (buckets.size >= maxBuckets) {
            const oldestKey = buckets.keys().next().value;
            if (oldestKey !== undefined) buckets.delete(oldestKey);
          }
        }
        buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
        return { allowed: true, retryAfterSec: 0 };
      }
      if (existing.count >= limit) {
        const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
        return { allowed: false, retryAfterSec };
      }
      existing.count += 1;
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}

export function readQueryParam(req: ApiRequest, key: string): string | undefined {
  if (req.query && key in req.query) {
    const val = req.query[key];
    return Array.isArray(val) ? val[0] : val;
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, "http://localhost");
      return parsed.searchParams.get(key) ?? undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
