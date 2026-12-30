/**
 * Client helpers for wallet sign-in (challenge-response) and the required username.
 * The session lives in an HttpOnly cookie; nothing secret is stored in JS.
 */
import { isJudgesPath } from "./judgesDemo";
import { loadWalletProfile } from "./walletProfile";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AccountState {
  configured: boolean;
  authenticated: boolean;
  username: string | null;
  playerId: string | null;
}

export const SIGNED_OUT: AccountState = { configured: false, authenticated: false, username: null, playerId: null };

function fetcher(fetchImpl?: FetchLike): FetchLike | null {
  if (isJudgesPath()) return null;
  if (fetchImpl) return fetchImpl;
  return typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const data = (await res.json()) as unknown;
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function stateFrom(data: Record<string, unknown>): AccountState {
  return {
    configured: data.configured === true,
    authenticated: data.authenticated === true,
    username: typeof data.username === "string" ? data.username : null,
    playerId: typeof data.player_id === "string" ? data.player_id : null,
  };
}

export async function fetchAccount(fetchImpl?: FetchLike): Promise<AccountState> {
  const fn = fetcher(fetchImpl);
  if (!fn) return SIGNED_OUT;
  try {
    const res = await fn("/api/auth", { method: "GET", credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!res.ok) return SIGNED_OUT;
    return stateFrom(await readJson(res));
  } catch {
    return SIGNED_OUT;
  }
}

interface FreighterSigner {
  signMessage?: (
    message: string,
    opts?: { address?: string }
  ) => Promise<string | { signedMessage?: unknown; signerAddress?: string; error?: unknown }>;
}

function toBase64(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) {
    let bin = "";
    for (const b of value) bin += String.fromCharCode(b);
    return btoa(bin);
  }
  if (value && typeof value === "object" && (value as { type?: string }).type === "Buffer") {
    const data = (value as { data?: unknown }).data;
    if (Array.isArray(data)) return toBase64(Uint8Array.from(data as number[]));
  }
  return null;
}

export function canSignMessages(): boolean {
  if (typeof window === "undefined") return false;
  const api = (window as unknown as { freighterApi?: FreighterSigner }).freighterApi;
  return Boolean(api && typeof api.signMessage === "function");
}

/** Asks Freighter to sign a SEP-53 message. Returns base64 signature or an error. */
export async function signWithFreighter(message: string, address: string): Promise<{ signature?: string; error?: string }> {
  const api = typeof window !== "undefined" ? (window as unknown as { freighterApi?: FreighterSigner }).freighterApi : undefined;
  if (!api?.signMessage) return { error: "Freighter with message signing is required to verify wallet ownership." };
  try {
    const res = await api.signMessage(message, { address });
    if (typeof res === "string") return { signature: res };
    if (res && typeof res === "object") {
      if (res.error) return { error: "Signature request was declined." };
      if (res.signerAddress && res.signerAddress !== address) return { error: "Freighter signed with a different account." };
      const sig = toBase64(res.signedMessage);
      if (sig) return { signature: sig };
    }
    return { error: "Freighter did not return a signature." };
  } catch {
    return { error: "Signature request was declined." };
  }
}

/** Full challenge-response: nonce -> wallet signature -> session cookie. */
export async function signInWithWallet(
  address: string,
  signer: (message: string, address: string) => Promise<{ signature?: string; error?: string }> = signWithFreighter,
  fetchImpl?: FetchLike
): Promise<{ ok: boolean; state?: AccountState; error?: string }> {
  const fn = fetcher(fetchImpl);
  if (!fn) return { ok: false, error: "Live Sync is unavailable here." };
  try {
    const nres = await fn("/api/auth", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "nonce", address }),
    });
    const nd = await readJson(nres);
    if (!nres.ok) return { ok: false, error: typeof nd.error === "string" ? nd.error : "Could not start sign-in." };
    if (nd.configured === false) return { ok: false, error: "Live Sync is not configured." };
    if (typeof nd.nonce !== "string" || typeof nd.message !== "string") return { ok: false, error: "Bad sign-in challenge." };
    const signed = await signer(nd.message, address);
    if (!signed.signature) return { ok: false, error: signed.error ?? "Signature missing." };
    const vres = await fn("/api/auth", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "verify", address, nonce: nd.nonce, signature: signed.signature }),
    });
    const vd = await readJson(vres);
    if (!vres.ok) return { ok: false, error: typeof vd.error === "string" ? vd.error : "Sign-in failed." };
    return { ok: true, state: stateFrom(vd) };
  } catch {
    return { ok: false, error: "Network error during sign-in." };
  }
}

export async function signOutWallet(fetchImpl?: FetchLike): Promise<void> {
  const fn = fetcher(fetchImpl);
  if (!fn) return;
  try {
    await fn("/api/auth", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
  } catch {
    /* ignore */
  }
}

export async function checkUsernameAvailable(
  username: string,
  fetchImpl?: FetchLike
): Promise<{ available: boolean; reason?: string }> {
  const fn = fetcher(fetchImpl);
  if (!fn) return { available: false, reason: "Unavailable" };
  try {
    const res = await fn("/api/username?username=" + encodeURIComponent(username), {
      method: "GET",
      credentials: "same-origin",
    });
    const d = await readJson(res);
    return { available: d.available === true, reason: typeof d.reason === "string" ? d.reason : undefined };
  } catch {
    return { available: false, reason: "Network error" };
  }
}

export async function claimUsername(
  username: string,
  fetchImpl?: FetchLike,
  googleExpected = false
): Promise<{ ok: boolean; username?: string; playerId?: string; error?: string }> {
  const fn = fetcher(fetchImpl);
  const profile = typeof window === "undefined" ? null : loadWalletProfile();
  if (!fn) return { ok: false, error: "Unavailable" };
  try {
    const res = await fn("/api/username", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, ...(profile?.wallet.publicKey ? { wallet_hint: profile.wallet.publicKey } : {}), google_expected: googleExpected }),
    });
    const d = await readJson(res);
    if (!res.ok || d.saved !== true) {
      return { ok: false, username: typeof d.username === "string" ? d.username : undefined, error: typeof d.error === "string" ? d.error : "Could not save username." };
    }
    return {
      ok: true,
      username: typeof d.username === "string" ? d.username : username,
      playerId: typeof d.player_id === "string" ? d.player_id : undefined,
    };
  } catch {
    return { ok: false, error: "Network error" };
  }
}

/** Client-side mirror of the server rule for instant feedback (server is authoritative). */
export function quickUsernameCheck(value: string): string | null {
  const t = value.trim();
  if (t.length < 3 || t.length > 20) return "Username must be 3-20 characters.";
  if (!/^[A-Za-z0-9_]+$/.test(t)) return "Use only letters, numbers, and underscores.";
  return null;
}

const FULL_ADDR = /G[A-Z2-7]{55}/g;
const SHORT_ADDR = /G[A-Z2-7]{3}\s*(?:\u2026|\.{2,3})\s*[A-Z2-7]{4}/g;

/** Defense in depth: never render a wallet address that slipped into a public name. */
export function hideAddresses(text: string): string {
  return text.replace(FULL_ADDR, "Hidden").replace(SHORT_ADDR, "Hidden");
}
