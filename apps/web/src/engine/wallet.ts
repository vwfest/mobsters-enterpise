/**
 * Shared Stellar wallet session for the top-bar Connect Wallet button,
 * Demo & Proof panel, HQ badge, and Live Sync player binding.
 *
 * Only PUBLIC Stellar addresses (G...) are ever accepted or stored.
 * Secret seeds (S...) are detected and rejected, and never stored or logged.
 */

export const WALLET_STORAGE_KEY = "mobsters_enterpise_wallet_v1";

export const SECRET_KEY_WARNING =
  "Never enter a Stellar secret key (S…). Only public wallet addresses (G…) are accepted.";

export const INVALID_ADDRESS_MESSAGE =
  "Enter a valid public Stellar address: 56 characters, starting with G.";

export type WalletMode = "freighter" | "public";

export interface WalletSession {
  connected: boolean;
  mode: WalletMode | null;
  publicKey: string | null;
  network: string | null;
}

export const DISCONNECTED_WALLET: WalletSession = {
  connected: false,
  mode: null,
  publicKey: null,
  network: null,
};

export type AddressCheck =
  | { ok: true; publicKey: string }
  | { ok: false; reason: "empty" | "secret" | "invalid"; error: string };

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PUBLIC_KEY_RE = /^G[A-Z2-7]{55}$/;
const VERSION_ED25519_PUBLIC = 6 << 3; // 0x30 -> 'G'
const MAX_INPUT_LENGTH = 256;

/** CRC16-XModem, as used by Stellar StrKey checksums. */
export function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0x0000;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32Decode(input: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of input) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** True only for a well-formed ed25519 public StrKey (G...) with a valid checksum. */
export function isValidStellarPublicKey(value: unknown): value is string {
  if (typeof value !== "string" || !PUBLIC_KEY_RE.test(value)) return false;
  const decoded = base32Decode(value);
  if (!decoded || decoded.length !== 35) return false;
  if (decoded[0] !== VERSION_ED25519_PUBLIC) return false;
  const payload = decoded.subarray(0, 33);
  const checksum = decoded[33] | (decoded[34] << 8);
  return crc16Xmodem(payload) === checksum;
}

/** Detects anything that looks like a Stellar secret seed so it is never accepted. */
export function looksLikeSecretSeed(raw: string): boolean {
  const compact = raw.replace(/[\s-]+/g, "");
  if (/^S[A-Z2-7]{55}$/i.test(compact)) return true;
  if (compact.length === 56 && /^s/i.test(compact)) return true;
  // Secret seed embedded anywhere (e.g. pasted with a label or quotes).
  if (/(^|[^A-Z2-7])S[A-Z2-7]{55}([^A-Z2-7]|$)/i.test(raw)) return true;
  return false;
}

/**
 * Validates user input for the "Link Public Stellar Address" field.
 * The returned error never echoes the input.
 */
export function checkPublicAddressInput(raw: unknown): AddressCheck {
  if (typeof raw !== "string") return { ok: false, reason: "invalid", error: INVALID_ADDRESS_MESSAGE };
  if (raw.length > MAX_INPUT_LENGTH) return { ok: false, reason: "invalid", error: INVALID_ADDRESS_MESSAGE };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: false, reason: "empty", error: "Paste your public Stellar address (G…)." };
  if (looksLikeSecretSeed(trimmed)) return { ok: false, reason: "secret", error: SECRET_KEY_WARNING };
  // Allow internal whitespace from copy/paste, but nothing else.
  const compact = trimmed.replace(/\s+/g, "");
  if (!isValidStellarPublicKey(compact)) return { ok: false, reason: "invalid", error: INVALID_ADDRESS_MESSAGE };
  return { ok: true, publicKey: compact };
}

export function shortenAddress(publicKey: string | null | undefined): string {
  if (!publicKey || publicKey.length < 12) return publicKey ?? "";
  return `${publicKey.slice(0, 4)}…${publicKey.slice(-4)}`;
}

export function walletModeLabel(session: WalletSession): string {
  if (!session.connected) return "Not connected";
  if (session.mode === "freighter") {
    const net = session.network ? session.network.toUpperCase() : "TESTNET";
    const pretty = net === "TESTNET" ? "Stellar Testnet" : net === "PUBLIC" ? "Stellar Mainnet" : net;
    return `Freighter · ${pretty}`;
  }
  return "Public Address";
}

interface ReadableStorage {
  getItem(key: string): string | null;
}
interface WritableStorage {
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): (ReadableStorage & WritableStorage) | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function sanitizeNetwork(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[^A-Za-z0-9 _-]/g, "").trim().slice(0, 32);
  return clean.length > 0 ? clean : null;
}

/** Loads a persisted session, discarding anything that is not a valid public G... address. */
export function loadWalletSession(storage?: ReadableStorage | null): WalletSession {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return DISCONNECTED_WALLET;
  try {
    const raw = store.getItem(WALLET_STORAGE_KEY);
    if (!raw || raw.length > 1024) return DISCONNECTED_WALLET;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DISCONNECTED_WALLET;
    if (parsed.mode !== "freighter" && parsed.mode !== "public") return DISCONNECTED_WALLET;
    if (!isValidStellarPublicKey(parsed.publicKey)) return DISCONNECTED_WALLET;
    return {
      connected: true,
      mode: parsed.mode,
      publicKey: parsed.publicKey,
      network: parsed.mode === "freighter" ? sanitizeNetwork(parsed.network) : null,
    };
  } catch {
    return DISCONNECTED_WALLET;
  }
}

/** Persists a session only if it holds a valid public G... address. */
export function saveWalletSession(session: WalletSession, storage?: WritableStorage | null): boolean {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return false;
  try {
    if (!session.connected || !session.mode || !isValidStellarPublicKey(session.publicKey)) {
      store.removeItem(WALLET_STORAGE_KEY);
      return false;
    }
    store.setItem(
      WALLET_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        mode: session.mode,
        publicKey: session.publicKey,
        network: session.mode === "freighter" ? sanitizeNetwork(session.network) : null,
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function clearWalletSession(storage?: WritableStorage | null): void {
  const store = storage === undefined ? defaultStorage() : storage;
  try {
    store?.removeItem(WALLET_STORAGE_KEY);
  } catch {
    // Storage unavailable; in-memory state is still cleared by the caller.
  }
}

/** Builds a linked-public-address session from user input, or returns the rejection. */
export function linkPublicAddress(
  raw: unknown,
  storage?: WritableStorage | null
): { session: WalletSession | null; check: AddressCheck } {
  const check = checkPublicAddressInput(raw);
  if (!check.ok) return { session: null, check };
  const session: WalletSession = { connected: true, mode: "public", publicKey: check.publicKey, network: null };
  saveWalletSession(session, storage);
  return { session, check };
}

/** Validates a Freighter result; only a valid public G... key becomes a session. */
export function sessionFromFreighter(result: {
  connected: boolean;
  publicKey: string | null;
  network: string | null;
}): WalletSession | null {
  if (!result.connected || !isValidStellarPublicKey(result.publicKey)) return null;
  return {
    connected: true,
    mode: "freighter",
    publicKey: result.publicKey,
    network: sanitizeNetwork(result.network) ?? "TESTNET",
  };
}

/**
 * Live Sync player id: the connected public G... address when a wallet is linked,
 * otherwise the local profile id. A G... address is 56 chars of [A-Z2-7], which
 * satisfies the API rule ^[A-Za-z0-9_-]{3,80}$.
 */
export function liveSyncPlayerId(profileId: string, session: WalletSession | null | undefined): string {
  if (session?.connected && isValidStellarPublicKey(session.publicKey)) return session.publicKey;
  return profileId;
}

/** Rewrites the local profile's id to the connected wallet id in an outgoing attack record. */
export function bindAttackIdsToWallet<T extends { attackerId: string; defenderId: string }>(
  entry: T,
  profileId: string,
  session: WalletSession | null | undefined
): T {
  const bound = liveSyncPlayerId(profileId, session);
  if (bound === profileId) return entry;
  return {
    ...entry,
    attackerId: entry.attackerId === profileId ? bound : entry.attackerId,
    defenderId: entry.defenderId === profileId ? bound : entry.defenderId,
  };
}

/** Maps a remote wallet id back to the local profile id so the viewer is recognised as self. */
export function aliasWalletSelf<T extends { player_id: string }>(
  players: T[],
  profileId: string,
  session: WalletSession | null | undefined
): T[] {
  const bound = liveSyncPlayerId(profileId, session);
  if (bound === profileId) return players;
  return players.map((p) => (p.player_id === bound ? { ...p, player_id: profileId } : p));
}

/** Maps the viewer's own opaque Live Sync id back to the local profile id so "self" is recognised. */
export function aliasSelfOpaque<T extends { player_id: string }>(
  players: T[],
  profileId: string,
  opaqueId: string | null | undefined
): T[] {
  if (!opaqueId) return players;
  return players.map((p) => (p.player_id === opaqueId ? { ...p, player_id: profileId } : p));
}

/** Rewrites the local profile's ids in an outgoing attack record to the viewer's opaque Live Sync id. */
export function bindAttackIdsToOpaque<T extends { attackerId: string; defenderId: string }>(
  entry: T,
  profileId: string,
  opaqueId: string | null | undefined
): T {
  if (!opaqueId) return entry;
  return {
    ...entry,
    attackerId: entry.attackerId === profileId ? opaqueId : entry.attackerId,
    defenderId: entry.defenderId === profileId ? opaqueId : entry.defenderId,
  };
}
