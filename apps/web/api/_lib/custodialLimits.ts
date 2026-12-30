/** Per-user token bucket: 15 immediate actions, refilling at 30 actions per minute. */
export const ACTION_BURST = 15;
export const ACTIONS_PER_MIN = 30;

export interface ActionLimiter {
  take(key: string, now: number): { allowed: boolean; retryAfterSec: number };
  refund(key: string, now: number): void;
}

export function createActionLimiter(capacity = ACTION_BURST, perMin = ACTIONS_PER_MIN, maxBuckets = 2000): ActionLimiter {
  const buckets = new Map<string, { tokens: number; at: number }>();
  const get = (key: string, now: number) => {
    let b = buckets.get(key);
    if (!b) {
      if (buckets.size >= maxBuckets) {
        for (const [k, old] of buckets) {
          if (old.tokens + Math.max(0, now - old.at) * perMin / 60_000 >= capacity) buckets.delete(k);
        }
        if (buckets.size >= maxBuckets) {
          const first = buckets.keys().next().value;
          if (first !== undefined) buckets.delete(first);
        }
      }
      b = { tokens: capacity, at: now };
      buckets.set(key, b);
    }
    b.tokens = Math.min(capacity, b.tokens + Math.max(0, now - b.at) * perMin / 60_000);
    b.at = Math.max(b.at, now);
    return b;
  };
  return {
    take(key, now) {
      const b = get(key, now);
      if (b.tokens >= 1) {
        b.tokens -= 1;
        return { allowed: true, retryAfterSec: 0 };
      }
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((1 - b.tokens) * 60 / perMin)) };
    },
    refund(key, now) {
      const b = get(key, now);
      b.tokens = Math.min(capacity, b.tokens + 1);
    },
  };
}
