/** Minimal Supabase REST helpers for the username / auth tables (service role, server-only). */
import type { FetchLike } from "./supabase.js";

export interface SbConfig {
  url: string;
  serviceKey: string;
}

function headers(cfg: SbConfig, extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: cfg.serviceKey,
    Authorization: "Bearer " + cfg.serviceKey,
    Accept: "application/json",
    ...extra,
  };
}

export async function sbSelect(fetchImpl: FetchLike, cfg: SbConfig, table: string, query: string): Promise<unknown[]> {
  const res = await fetchImpl(cfg.url + "/rest/v1/" + table + "?" + query, { method: "GET", headers: headers(cfg) });
  if (!res.ok) throw new Error("select failed");
  const rows = (await res.json()) as unknown;
  return Array.isArray(rows) ? rows : [];
}

export async function sbInsert(
  fetchImpl: FetchLike,
  cfg: SbConfig,
  table: string,
  row: Record<string, unknown>
): Promise<{ status: number; ok: boolean }> {
  const res = await fetchImpl(cfg.url + "/rest/v1/" + table, {
    method: "POST",
    headers: headers(cfg, { "Content-Type": "application/json", Prefer: "return=minimal" }),
    body: JSON.stringify(row),
  });
  return { status: res.status, ok: res.ok };
}

/** Conditional update; returns the rows that were actually updated. */
export async function sbPatchReturning(
  fetchImpl: FetchLike,
  cfg: SbConfig,
  table: string,
  query: string,
  patch: Record<string, unknown>
): Promise<unknown[]> {
  const res = await fetchImpl(cfg.url + "/rest/v1/" + table + "?" + query, {
    method: "PATCH",
    headers: headers(cfg, { "Content-Type": "application/json", Prefer: "return=representation" }),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error("update failed");
  const rows = (await res.json()) as unknown;
  return Array.isArray(rows) ? rows : [];
}

export interface UsernameRow {
  wallet_address: string;
  username: string;
}

/** Loads the username directory (bounded). */
export async function loadUsernames(fetchImpl: FetchLike, cfg: SbConfig): Promise<UsernameRow[]> {
  const rows = await sbSelect(fetchImpl, cfg, "me_usernames", "select=wallet_address,username&limit=5000");
  const out: UsernameRow[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.wallet_address === "string" && typeof o.username === "string" && /^[A-Za-z0-9_]{3,20}$/.test(o.username)) {
      out.push({ wallet_address: o.wallet_address, username: o.username });
    }
  }
  return out;
}

export async function usernameForWallet(fetchImpl: FetchLike, cfg: SbConfig, wallet: string): Promise<string | null> {
  const rows = await sbSelect(
    fetchImpl,
    cfg,
    "me_usernames",
    "select=wallet_address,username&wallet_address=eq." + encodeURIComponent(wallet) + "&limit=1"
  );
  const r = rows[0] as Record<string, unknown> | undefined;
  return r && typeof r.username === "string" && /^[A-Za-z0-9_]{3,20}$/.test(r.username) ? r.username : null;
}
