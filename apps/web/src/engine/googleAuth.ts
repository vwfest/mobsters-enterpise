/** Google sign-in client (Supabase Auth PKCE). No SDK dependency. */
import { isJudgesPath } from "./judgesDemo";
import { loadWalletProfile, rememberWalletProfile, setPendingLink } from "./walletProfile";

export interface GoogleState {
  enabled: boolean;
  signedIn: boolean;
  username: string | null;
  linkedWallet: boolean;
  playerId?: string | null;
  walletPlayerId?: string | null;
  canMerge?: boolean;
  walletUsername?: string | null;
  conflict?: boolean;
}

export const GOOGLE_SIGNED_OUT: GoogleState = { enabled: false, signedIn: false, username: null, linkedWallet: false };
const VERIFIER_KEY = "mobsters_enterpise_pkce_v1";

function toState(d: Record<string, unknown>): GoogleState {
  return {
    enabled: d.enabled === true,
    signedIn: d.signed_in === true,
    username: typeof d.username === "string" ? d.username : null,
    linkedWallet: d.linked_wallet === true,
    playerId: typeof d.player_id === "string" ? d.player_id : null,
    walletPlayerId: typeof d.wallet_player_id === "string" ? d.wallet_player_id : null,
    canMerge: d.can_merge === true,
    walletUsername: typeof d.wallet_username === "string" ? d.wallet_username : null,
    conflict: d.conflict === true,
  };
}

async function json(res: Response): Promise<Record<string, unknown>> {
  try {
    const d = (await res.json()) as unknown;
    return d && typeof d === "object" ? (d as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function fetchGoogleState(): Promise<GoogleState> {
  if (isJudgesPath()) return GOOGLE_SIGNED_OUT;
  try {
    return toState(await json(await fetch("/api/google", { credentials: "same-origin" })));
  } catch {
    return GOOGLE_SIGNED_OUT;
  }
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function walletHint(): Record<string, string> {
  const profile = loadWalletProfile();
  return profile?.wallet.publicKey ? { wallet_hint: profile.wallet.publicKey } : {};
}

export async function startGoogleSignIn(profileId?: string): Promise<{ ok: boolean; error?: string }> {
  if (isJudgesPath()) return { ok: false, error: "Not available here." };
  try {
    const cfg = await json(await fetch("/api/google?action=config", { credentials: "same-origin" }));
    if (cfg.enabled !== true || typeof cfg.supabase_url !== "string" || typeof cfg.anon_key !== "string") {
      return { ok: false, error: "Google sign-in is not set up yet." };
    }
    const rnd = new Uint8Array(48);
    crypto.getRandomValues(rnd);
    const verifier = b64url(rnd);
    sessionStorage.setItem(VERIFIER_KEY, verifier);
    const profile = loadWalletProfile();
    if (profile) {
      rememberWalletProfile({ ...profile, profileId: profileId ?? profile.profileId });
      setPendingLink(true);
    } else {
      setPendingLink(false);
    }
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    const redirect = window.location.origin + "/play";
    const url =
      cfg.supabase_url.replace(/\/+$/, "") +
      "/auth/v1/authorize?provider=google&redirect_to=" + encodeURIComponent(redirect) +
      "&code_challenge=" + challenge + "&code_challenge_method=s256" +
      "&apikey=" + encodeURIComponent(cfg.anon_key);
    window.location.assign(url);
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not start Google sign-in." };
  }
}

/** Completes PKCE if the URL carries ?code=. Returns null when there is nothing to complete. */
export async function completeGoogleSignIn(): Promise<{ ok: boolean; state?: GoogleState; error?: string } | null> {
  if (isJudgesPath() || typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  if (!code) return null;
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
  params.delete("code");
  const clean = window.location.pathname + (params.toString() ? "?" + params.toString() : "") + window.location.hash;
  window.history.replaceState(window.history.state, "", clean);
  if (!verifier) return { ok: false, error: "Sign-in expired. Please try Google sign-in again." };
  try {
    const res = await fetch("/api/google", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "exchange_code", code, code_verifier: verifier, ...walletHint() }),
    });
    const d = await json(res);
    if (!res.ok) return { ok: false, error: typeof d.error === "string" ? d.error : "Google sign-in failed." };
    return { ok: true, state: toState(d), ...(typeof d.message === "string" ? { error: d.message } : {}) };
  } catch {
    return { ok: false, error: "Network error during Google sign-in." };
  }
}

async function accountAction(body: Record<string, unknown>): Promise<{ ok: boolean; username?: string; error?: string }> {
  if (isJudgesPath()) return { ok: false, error: "Not available here." };
  try {
    const res = await fetch("/api/google", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await json(res);
    if (!res.ok || (d.linked !== true && d.ok !== true)) {
      return { ok: false, error: typeof d.error === "string" ? d.error : "Could not link accounts." };
    }
    return { ok: true, username: typeof d.username === "string" ? d.username : undefined };
  } catch {
    return { ok: false, error: "Network error while linking." };
  }
}

export function linkGoogleToWallet(): Promise<{ ok: boolean; username?: string; error?: string }> {
  return accountAction({ action: "link", ...walletHint() });
}

export function mergeGoogleIntoWallet(googleUsername: string, walletUsername: string | null) {
  return accountAction({ action: "merge", confirm: true, google_username: googleUsername, wallet_username: walletUsername, ...walletHint() });
}

export function continueGoogleOnly() {
  return accountAction({ action: "continue_google_only", confirm: true });
}

export async function signOutGoogle(): Promise<void> {
  setPendingLink(false);
  try {
    await fetch("/api/google", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
  } catch {
    /* ignore */
  }
}
