/**
 * Per-player token bucket: a burst of 3 actions, refilling 3 actions per second,
 * with a ceiling of 120 accepted actions per rolling minute for abuse protection.
 *
 * Keys identify signed-in players by Google subject or verified wallet address.
 * This state is kept in memory per serverless instance. Vercel instances do not
 * share it, and cold starts reset it; that is acceptable for this Testnet beta.
 */
export const ACTION_BURST = 3;
export const ACTIONS_PER_SECOND = 3;
export const ACTIONS_PER_MIN = 120;

export interface ActionLimiter {
  take(key: string, now: number): { allowed: boolean; retryAfterSec: number };
}

interface Bucket {
  tokens: number;
  at: number;
  accepted: number[];
}

export function createActionLimiter(
  capacity = ACTION_BURST,
  perMin = ACTIONS_PER_SECOND * 60,
  maxBuckets = 2000,
  minuteLimit = ACTIONS_PER_MIN
): ActionLimiter {
  const buckets = new Map<string, Bucket>();
  return {
    take(key, now) {
      let b = buckets.get(key);
      if (!b) {
        if (buckets.size >= maxBuckets) {
          for (const [k, old] of buckets) {
            if (now - old.at >= 60_000) buckets.delete(k);
          }
          if (buckets.size >= maxBuckets) {
            const first = buckets.keys().next().value;
            if (first !== undefined) buckets.delete(first);
          }
        }
        b = { tokens: capacity, at: now, accepted: [] };
        buckets.set(key, b);
      }
      const t = Math.max(b.at, now);
      b.tokens = Math.min(capacity, b.tokens + (t - b.at) * perMin / 60_000);
      b.at = t;
      b.accepted = b.accepted.filter((at) => t - at < 60_000);

      if (b.accepted.length >= minuteLimit) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((b.accepted[0] + 60_000 - t) / 1000)) };
      }
      if (b.tokens + 1e-9 < 1) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((1 - b.tokens) * 60 / perMin)) };
      }
      b.tokens = Math.max(0, b.tokens - 1);
      b.accepted.push(t);
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}
