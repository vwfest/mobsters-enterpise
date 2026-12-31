/** Browser memory of a wallet profile. This is only a UI hint; the server requires signed sessions. */
import { isValidStellarPublicKey, loadWalletSession, type WalletSession } from "./wallet";
import { contractKey } from "./saveVersion";

export const WALLET_PROFILE_KEY = contractKey("mobsters_enterpise_wallet_profile_v1");
export const PENDING_LINK_KEY = contractKey("mobsters_enterpise_pending_google_link_v1");
export const MERGE_SEEN_KEY = contractKey("mobsters_enterpise_merge_seen_v1");

export interface WalletProfile {
  wallet: WalletSession;
  profileId: string | null;
  username: string | null;
}

function storage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

export function loadWalletProfile(): WalletProfile | null {
  const current = loadWalletSession();
  let saved: WalletProfile | null = null;
  try {
    const raw = storage()?.getItem(WALLET_PROFILE_KEY);
    if (raw && raw.length < 2048) {
      const d = JSON.parse(raw) as Record<string, any>;
      const w = d?.wallet;
      if (w && (w.mode === "freighter" || w.mode === "public") && isValidStellarPublicKey(w.publicKey)) {
        saved = {
          wallet: { connected: true, mode: w.mode, publicKey: w.publicKey, network: typeof w.network === "string" ? w.network : null },
          profileId: typeof d.profileId === "string" ? d.profileId : null,
          username: typeof d.username === "string" ? d.username : null,
        };
      }
    }
  } catch {
    // Ignore corrupt browser data.
  }
  if (current.connected && current.publicKey) {
    if (saved?.wallet.publicKey === current.publicKey) return { ...saved, wallet: current };
    return { wallet: current, profileId: null, username: null };
  }
  return saved;
}

export function rememberWalletProfile(profile: WalletProfile): void {
  if (!profile.wallet.connected || !isValidStellarPublicKey(profile.wallet.publicKey)) return;
  try { storage()?.setItem(WALLET_PROFILE_KEY, JSON.stringify(profile)); } catch { /* ignore */ }
}

export function forgetWalletProfile(): void {
  try { storage()?.removeItem(WALLET_PROFILE_KEY); } catch { /* ignore */ }
  setPendingLink(false);
}

export function setPendingLink(pending: boolean): void {
  try {
    if (pending) storage()?.setItem(PENDING_LINK_KEY, String(Date.now()));
    else storage()?.removeItem(PENDING_LINK_KEY);
  } catch { /* ignore */ }
}

export function hasPendingLink(): boolean {
  try {
    const t = Number(storage()?.getItem(PENDING_LINK_KEY));
    return Number.isFinite(t) && t > 0 && Date.now() - t >= -60_000 && Date.now() - t < 24 * 60 * 60 * 1000;
  } catch { return false; }
}

export function mergePromptKey(googleUsername: string, walletUsername: string | null): string {
  return MERGE_SEEN_KEY + ":" + googleUsername.toLowerCase() + ":" + (walletUsername ?? "").toLowerCase();
}

export function hasSeenMerge(key: string): boolean {
  try { return storage()?.getItem(key) === "1"; } catch { return false; }
}
export function markMergeSeen(key: string): void {
  try { storage()?.setItem(key, "1"); } catch { /* ignore */ }
}
