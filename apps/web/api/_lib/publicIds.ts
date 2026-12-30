/** Maps stored Live Sync ids (which may be raw G... wallets) to opaque public ids and usernames. */
import { deriveKey, opaqueIdFor, scrubAddresses, type AuthEnv } from "./auth.js";
import { loadUsernames, type SbConfig } from "./store.js";
import type { FetchLike } from "./supabase.js";

export interface PublicIdMap {
  /** stored id -> opaque public id */
  idFor(storedId: string): string;
  /** stored id (wallet or opaque) -> username, if that player claimed one */
  usernameFor(storedId: string): string | null;
}

export async function buildPublicIdMap(fetchImpl: FetchLike, cfg: SbConfig, env: AuthEnv): Promise<PublicIdMap | null> {
  const key = await deriveKey(env, "opaque-id-v1");
  if (!key) return null;
  const rows = await loadUsernames(fetchImpl, cfg);
  const cache = new Map<string, string>();
  const usernameByStored = new Map<string, string>();
  const usernameByOpaque = new Map<string, string>();
  for (const r of rows) {
    const op = await opaqueIdFor(key, r.wallet_address);
    cache.set(r.wallet_address, op);
    usernameByStored.set(r.wallet_address, r.username);
    usernameByOpaque.set(op, r.username);
  }
  // Pre-compute opaque ids lazily for unknown ids.
  const pending = new Map<string, string>();
  return {
    idFor(storedId: string) {
      return cache.get(storedId) ?? pending.get(storedId) ?? storedId;
    },
    usernameFor(storedId: string) {
      return usernameByStored.get(storedId) ?? usernameByOpaque.get(storedId) ?? null;
    },
  };
}

/** Fills the opaque-id cache for a set of stored ids (async step before idFor). */
export async function primeIds(env: AuthEnv, ids: Iterable<string>): Promise<Map<string, string>> {
  const key = await deriveKey(env, "opaque-id-v1");
  const out = new Map<string, string>();
  if (!key) return out;
  for (const id of ids) out.set(id, await opaqueIdFor(key, id));
  return out;
}

/** Public display name: the username when claimed, otherwise the stored name with any address scrubbed. */
export function publicName(username: string | null, storedName: string, fallback: string): string {
  if (username) return username;
  const scrubbed = scrubAddresses(storedName).trim();
  return scrubbed.length > 0 ? scrubbed : fallback;
}

/** Public record id: scrub embedded addresses; if anything address-like remains, replace with a keyed hash. */
export async function publicRecordId(env: AuthEnv, id: string): Promise<string> {
  const scrubbed = scrubAddresses(id);
  if (scrubbed === id && !/G[A-Z2-7]{20,}/.test(id)) return id;
  const key = await deriveKey(env, "opaque-id-v1");
  if (!key) return "atk_hidden";
  return "atk_" + (await opaqueIdFor(key, id)).slice(2);
}
