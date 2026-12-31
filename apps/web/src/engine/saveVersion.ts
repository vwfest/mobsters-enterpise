import { TESTNET_MANIFEST } from "./testnet";

/**
 * One-time, versioned save migration for /play. Game state is namespaced and tied
 * to the active contract ID, so a new contract starts every browser fresh automatically.
 * Terms acceptance, wallet session and /judges storage are never touched.
 */
export const CONTRACT_NS = TESTNET_MANIFEST.contractId.slice(-8).toLowerCase();
export function contractKey(base: string): string {
  return base + "_" + CONTRACT_NS;
}

export const SAVE_VERSION = "contract:" + TESTNET_MANIFEST.contractId;
export const SAVE_VERSION_KEY = "mobsters_enterpise_save_version";

const GAME_KEYS = [
  "mobsters_enterpise_world_v1",
  "mobsters_enterpise_presence_v1",
  "mobsters_enterpise_deposit_cap_v1",
  "mobsters_enterpise_deposit_cap",
  "mobsters_enterpise_next_move_dismissed_v1",
  "mobsters_enterpise_wallet_profile_v1",
  "mobsters_enterpise_pending_google_link_v1",
  "mobsters_enterpise_merge_seen_v1",
];
const GAME_PREFIXES = [
  "mobsters_enterpise_raid_alerts_v1_",
  "mobsters_enterpise_world_v1_",
  "mobsters_enterpise_presence_v1_",
  "mobsters_enterpise_deposit_cap_v1_",
  "mobsters_enterpise_deposit_cap_",
  "mobsters_enterpise_next_move_dismissed_v1_",
  "mobsters_enterpise_wallet_profile_v1_",
  "mobsters_enterpise_pending_google_link_v1_",
  "mobsters_enterpise_merge_seen_v1_",
];

export function migratePlaySaves(storage: Storage | undefined, pathname: string): "skipped" | "kept" | "reset" {
  if (!storage) return "skipped";
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/judges") return "skipped";
  try {
    if (storage.getItem(SAVE_VERSION_KEY) === SAVE_VERSION) return "kept";
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k) keys.push(k);
    }
    for (const k of keys) {
      if (k.includes("judges")) continue;
      if (GAME_KEYS.includes(k) || GAME_PREFIXES.some((p) => k.startsWith(p))) storage.removeItem(k);
    }
    storage.setItem(SAVE_VERSION_KEY, SAVE_VERSION);
    return "reset";
  } catch {
    return "skipped";
  }
}
