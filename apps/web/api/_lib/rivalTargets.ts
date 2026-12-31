import { deriveKey, opaqueIdFor, type AuthEnv } from "./auth.js";
import { GAME_CONTRACT } from "./txGuard.js";

export const RIVAL_ID_RE = /^r_[A-Za-z0-9_-]{22}$/;

export function rivalKey(env: AuthEnv): Promise<Uint8Array | null> {
  return deriveKey(env, "rival-target-v1:" + GAME_CONTRACT);
}

export async function rivalId(key: Uint8Array, roundId: number, owner: string): Promise<string> {
  return "r_" + (await opaqueIdFor(key, JSON.stringify([GAME_CONTRACT, roundId, owner]))).slice(2);
}

export type RivalResolution =
  | { ok: true; address: string }
  | { ok: false; status: number; error: string };

/** Resolve only against the current contract round. The client never supplies an address. */
export async function resolveRival(
  id: unknown,
  viewer: string,
  key: Uint8Array,
  roundId: number,
  owners: Map<string, boolean>,
  action: "attack" | "scout_enterprise",
): Promise<RivalResolution> {
  const stale = { ok: false as const, status: 404, error: "That rival is no longer available. Refresh the Rivals list and choose again." };
  if (typeof id !== "string" || !RIVAL_ID_RE.test(id)) return stale;
  let found: string | null = null;
  let settled = false;
  for (const [owner, isSettled] of owners) {
    if (await rivalId(key, roundId, owner) === id) {
      if (found !== null) return stale;
      found = owner;
      settled = isSettled;
    }
  }
  if (found === null || settled) return stale;
  if (found === viewer) {
    return { ok: false, status: 400, error: action === "attack" ? "Cannot attack yourself." : "Cannot scout yourself." };
  }
  return { ok: true, address: found };
}
