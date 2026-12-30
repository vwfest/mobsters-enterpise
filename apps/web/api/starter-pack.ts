/**
 * /api/starter-pack — one 100 Test USDC starter pack per Google account, 50 new packs per UTC day.
 *   GET  -> { eligible, claimed, label }
 *   POST -> reserves a pack atomically, transfers from the server-held distributor on TESTNET.
 * Label: "Beta · Test USDC, no real value". The distributor secret (ME_DISTRIBUTOR_SECRET) never leaves the server.
 * Recipient: the wallet linked to the Google player's username, else their Google-only custodial account.
 */
import {
  applySecurityHeaders,
  createRateLimiter,
  getClientIp,
  getSupabaseConfig,
  parseJsonBody,
  sendJson,
  type ApiRequest,
  type ApiResponse,
  type HandlerDeps,
} from "./_lib/supabase.js";
import { decodeStellarPublicKey, isCrossSiteWrite } from "./_lib/auth.js";
import { readGoogleSession } from "./_lib/googleJwt.js";
import { sbPatchReturning, sbSelect } from "./_lib/store.js";
import { decryptSeed, importSeedForSigning, loadCustodial } from "./_lib/custody.js";
import { TESTNET_PASSPHRASE, decodeAccountId } from "./_lib/txGuard.js";
import {
  DAILY_PACK_CAP,
  PACK_LABEL,
  attachPackSignature,
  buildPackTransfer,
  buildTrustlineTx,
  decodeStellarSecret,
  hasTestUsdcTrustline,
  inspectPackEnvelope,
  packSignatureBase,
} from "./_lib/starterPack.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const limiterDefault = createRateLimiter();
export const PACK_LEASE_MS = 2 * 60_000;

export interface StarterDeps extends Omit<HandlerDeps, "env"> {
  env?: () => Record<string, string | undefined>;
  sleep?: (ms: number) => Promise<void>;
}

function procEnv(): Record<string, string | undefined> {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env ?? {};
}

async function rpc(f: typeof fetch, method: string, params: unknown): Promise<Record<string, unknown> | null> {
  try {
    const res = await f(RPC_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    if (!res.ok) return null;
    const d = (await res.json()) as { result?: Record<string, unknown> };
    return d.result ?? null;
  } catch {
    return null;
  }
}

async function sbRpc(f: typeof fetch, cfg: { url: string; serviceKey: string }, fn: string, args: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await f(cfg.url + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: { apikey: cfg.serviceKey, Authorization: "Bearer " + cfg.serviceKey, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!res.ok) return null;
    const d = (await res.json()) as unknown;
    return typeof d === "string" ? d : null;
  } catch {
    return null;
  }
}

function hex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

export function createStarterPackHandler(deps: StarterDeps = {}) {
  const getEnv = deps.env ?? procEnv;
  const fetchImpl = (deps.fetchImpl ?? globalThis.fetch.bind(globalThis)) as typeof fetch;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const limiter = deps.rateLimiter ?? limiterDefault;

  async function ensureTrustline(sub: string, account: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const env = getEnv();
    const config = getSupabaseConfig(env);
    const load = async () => {
      const r = await fetchImpl(HORIZON_URL + "/accounts/" + account, { headers: { Accept: "application/json" } }).catch(() => null);
      if (!r || !r.ok) return null;
      return (await r.json().catch(() => null)) as Record<string, unknown> | null;
    };
    const acc = await load();
    if (!acc) return { ok: false, status: 502, error: "Testnet is unavailable." };
    if (hasTestUsdcTrustline(acc)) return { ok: true };
    const seqStr = acc.sequence;
    if (!config || typeof seqStr !== "string" || !/^[0-9]{1,20}$/.test(seqStr)) return { ok: false, status: 502, error: "Testnet is unavailable." };
    const row = await loadCustodial(fetchImpl, config, sub).catch(() => null);
    if (!row || row.public_key !== account) return { ok: false, status: 409, error: "No Testnet account to receive the starter pack." };
    const seed = await decryptSeed(env as { ME_CUSTODY_KEY?: string }, sub, row).catch(() => null);
    const raw = decodeAccountId(account);
    if (!seed || !raw) return { ok: false, status: 503, error: "Starter packs are not set up yet." };
    try {
      const unsigned = buildTrustlineTx({ account, sequence: BigInt(seqStr), nowSec: Math.floor(now() / 1000), networkPassphrase: TESTNET_PASSPHRASE });
      const base = await packSignatureBase(unsigned, TESTNET_PASSPHRASE);
      if (!base) return { ok: false, status: 500, error: "Could not prepare the Test USDC trustline." };
      const key = await importSeedForSigning(seed, raw);
      const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", key, base as BufferSource));
      const signed = attachPackSignature(unsigned, raw, sig);
      if (!signed) return { ok: false, status: 500, error: "Could not prepare the Test USDC trustline." };
      await fetchImpl(HORIZON_URL + "/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ tx: signed }).toString(),
      }).catch(() => null);
      const after = await load();
      if (after && hasTestUsdcTrustline(after)) return { ok: true };
      return { ok: false, status: 502, error: "Could not add the Test USDC trustline. Please try again." };
    } finally {
      seed.fill(0);
    }
  }

  return async function starterPackHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
    applySecurityHeaders(req, res);
    res.setHeader("Cache-Control", "no-store");
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") return sendJson(res, 204, {});
    if (method !== "GET" && method !== "POST") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      return sendJson(res, 405, { error: "Method not allowed." });
    }
    const rate = limiter.check("starter:" + getClientIp(req), 20, 60_000, now());
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSec));
      return sendJson(res, 429, { error: "Too many requests. Please slow down." });
    }
    const env = getEnv();
    const config = getSupabaseConfig(env);
    const sub = await readGoogleSession(req, env, now());
    if (!sub) return sendJson(res, 401, { error: "Sign in with Google first." });
    if (!config) return sendJson(res, 503, { error: "Starter packs are not set up yet." });

    let recipient: string | null = null;
    let kind: "custodial" | "wallet" = "custodial";
    let existing: Record<string, unknown> | undefined;
    try {
      // Separate identities: a Google player's starter pack always goes to the game-held
      // Testnet account, never to a wallet that was linked in the past.
      const c = await loadCustodial(fetchImpl, config, sub);
      if (c?.funded_at) recipient = c.public_key;
      existing = (await sbSelect(fetchImpl, config, "me_starter_packs", "select=status,tx_hash,updated_at,valid_until&google_user_id=eq." + sub + "&limit=1"))[0] as Record<string, unknown> | undefined;
    } catch {
      return sendJson(res, 502, { error: "Starter pack service unavailable." });
    }

    // Lease recovery for a reserved pack whose outcome is unknown.
    if (existing && existing.status === "reserved") {
      const updated = typeof existing.updated_at === "string" ? Date.parse(existing.updated_at) : NaN;
      if (Number.isFinite(updated) && now() - updated >= PACK_LEASE_MS) {
        const h = typeof existing.tx_hash === "string" && /^[0-9a-f]{64}$/.test(existing.tx_hash) ? existing.tx_hash : null;
        const cas = (patch: Record<string, unknown>) =>
          sbPatchReturning(fetchImpl, config, "me_starter_packs", "google_user_id=eq." + sub + "&status=eq.reserved&updated_at=eq." + encodeURIComponent(String(existing!.updated_at)), { ...patch, updated_at: new Date(now()).toISOString() }).catch(() => []);
        if (!h) {
          // Nothing was prepared, so nothing was submitted.
          if ((await cas({ status: "failed" })).length === 1) existing = { ...existing, status: "failed" };
        } else {
          const g = await rpc(fetchImpl, "getTransaction", { hash: h });
          const st = g && typeof g.status === "string" ? g.status : null;
          if (st === "SUCCESS") {
            if ((await cas({ status: "sent" })).length === 1) existing = { ...existing, status: "sent" };
          } else if (st === "FAILED") {
            if ((await cas({ status: "failed" })).length === 1) existing = { ...existing, status: "failed" };
          } else if (st === "NOT_FOUND") {
            const vu = typeof existing.valid_until === "string" ? Date.parse(existing.valid_until) : NaN;
            // Only after the time bound (+grace) can the prepared transfer no longer land.
            if (Number.isFinite(vu) && now() >= vu + 30_000) {
              if ((await cas({ status: "failed", tx_hash: null })).length === 1) existing = { ...existing, status: "failed", tx_hash: null };
            }
          }
        }
      }
    }
    const claimed = Boolean(existing && existing.status !== "failed");

    if (method === "GET") {
      const tx = existing && typeof existing.tx_hash === "string" && /^[0-9a-f]{64}$/.test(existing.tx_hash) ? existing.tx_hash : null;
      return sendJson(res, 200, {
        eligible: Boolean(recipient) && !claimed,
        claimed,
        status: existing ? existing.status : null,
        tx_hash: existing && existing.status === "sent" ? tx : null,
        label: PACK_LABEL,
      });
    }
    if (isCrossSiteWrite(req)) return sendJson(res, 403, { error: "Cross-site request blocked." });
    const parsed = parseJsonBody(req.body ?? {}, 1024);
    if (!parsed.ok) return sendJson(res, parsed.status, { error: parsed.error });
    for (const k of Object.keys(parsed.data)) {
      if (/xdr|recipient|address|amount|network/i.test(k)) return sendJson(res, 400, { error: "Unexpected field." });
    }
    if (claimed) return sendJson(res, 409, { error: "This Google account already received its starter pack.", label: PACK_LABEL });
    if (!recipient) return sendJson(res, 409, { error: "No Testnet account or linked wallet to receive the starter pack." });
    // A friendbot-funded custodial account has no Test USDC trustline, and the SAC
    // transfer fails without one. Add it (signed by the game-held account) before reserving.
    if (kind === "custodial") {
      const ready = await ensureTrustline(sub, recipient);
      if (!ready.ok) return sendJson(res, ready.status, { error: ready.error });
    }

    const seed = decodeStellarSecret(env.ME_DISTRIBUTOR_SECRET);
    if (!seed) return sendJson(res, 503, { error: "Starter packs are not set up yet." });
    try {
      const verdict = await sbRpc(fetchImpl, config, "me_reserve_starter_pack", { p_google: sub, p_recipient: recipient, p_kind: kind, p_daily_cap: DAILY_PACK_CAP });
      if (verdict === "already_claimed") return sendJson(res, 409, { error: "This Google account already received its starter pack.", label: PACK_LABEL });
      if (verdict === "daily_cap") return sendJson(res, 429, { error: "Today's starter packs are all claimed. Try again tomorrow.", label: PACK_LABEL });
      if (verdict !== "reserved") return sendJson(res, 502, { error: "Could not reserve a starter pack." });

      const setStatus = async (status: "sent" | "failed", tx: string | null) => {
        try {
          await sbPatchReturning(fetchImpl, config, "me_starter_packs", "google_user_id=eq." + sub, { status, tx_hash: tx, updated_at: new Date(now()).toISOString() });
        } catch {
          /* best effort */
        }
      };

      const distributor = distributorFromEnv(env);

      if (!distributor) {
        await setStatus("failed", null);
        return sendJson(res, 500, { error: "Distributor unavailable." });
      }
      const acc = await fetchImpl(HORIZON_URL + "/accounts/" + distributor.pub, { headers: { Accept: "application/json" } }).catch(() => null);
      const seqStr = acc && acc.ok ? ((await acc.json()) as { sequence?: unknown }).sequence : null;
      if (typeof seqStr !== "string" || !/^[0-9]{1,20}$/.test(seqStr)) {
        await setStatus("failed", null);
        return sendJson(res, 502, { error: "Testnet is unavailable." });
      }
      const base = { distributor: distributor.pub, recipient, sequence: BigInt(seqStr), nowSec: Math.floor(now() / 1000), networkPassphrase: TESTNET_PASSPHRASE };
      const sim = await rpc(fetchImpl, "simulateTransaction", { transaction: buildPackTransfer(base) });
      if (!sim || typeof sim.error === "string" || typeof sim.transactionData !== "string") {
        await setStatus("failed", null);
        return sendJson(res, 422, { error: "The starter pack transfer could not be prepared." });
      }
      const results = Array.isArray(sim.results) ? (sim.results as Record<string, unknown>[]) : [];
      const auth = Array.isArray(results[0]?.auth) ? (results[0].auth as unknown[]).filter((a): a is string => typeof a === "string") : [];
      const minFee = typeof sim.minResourceFee === "string" && /^[0-9]{1,12}$/.test(sim.minResourceFee) ? Number(sim.minResourceFee) : 0;
      const unsigned = buildPackTransfer({ ...base, sorobanDataB64: sim.transactionData, authB64: auth, fee: 100_000 + minFee });
      if (!inspectPackEnvelope(unsigned, distributor.pub, TESTNET_PASSPHRASE)) {
        await setStatus("failed", null);
        return sendJson(res, 500, { error: "Transfer failed the safety check." });
      }
      const hash = await packSignatureBase(unsigned, TESTNET_PASSPHRASE);
      if (!hash) throw new Error("hash");
      const key = await importSeedForSigning(seed, distributor.raw);
      const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", key, hash as BufferSource));
      const vk = await crypto.subtle.importKey("raw", distributor.raw as BufferSource, { name: "Ed25519" }, false, ["verify"]);
      if (!(await crypto.subtle.verify("Ed25519", vk, sig as BufferSource, hash as BufferSource))) {
        await setStatus("failed", null);
        return sendJson(res, 500, { error: "Distributor unavailable." });
      }
      const signed = attachPackSignature(unsigned, distributor.raw, sig);
      if (!signed) throw new Error("sign");
      const txHash = hex(hash);
      await sbPatchReturning(fetchImpl, config, "me_starter_packs", "google_user_id=eq." + sub, { tx_hash: txHash, valid_until: new Date((base.nowSec + 120) * 1000).toISOString(), updated_at: new Date(now()).toISOString() });
      // If the player linked or merged a wallet after this pack was reserved, do not send
      // a new pack to a now-dormant custodial account. The player can retry the unsent pack.
      if (kind === "custodial") {
        const latest = await sbSelect(fetchImpl, config, "me_usernames", "select=wallet_address&google_user_id=eq." + sub + "&limit=1").catch(() => null);
        if (!latest) {
          await setStatus("failed", null);
          return sendJson(res, 409, { error: "Your account changed before the starter pack was sent. Please try again." });
        }
      }
      const sent = await rpc(fetchImpl, "sendTransaction", { transaction: signed });
      if (!sent || sent.status === "TRY_AGAIN_LATER") {
        // Unknown outcome: keep reserved with the hash; lease recovery checks the chain.
        return sendJson(res, 202, { tx_hash: txHash, status: "pending", amount_usdc: "100", label: PACK_LABEL });
      }
      if (sent.status === "ERROR") {
        await setStatus("failed", txHash);
        return sendJson(res, 502, { error: "Testnet did not accept the starter pack transfer." });
      }
      let status = "pending";
      for (let i = 0; i < 10; i++) {
        await sleep(1000);
        const g = await rpc(fetchImpl, "getTransaction", { hash: txHash });
        if (g && typeof g.status === "string" && g.status !== "NOT_FOUND") { status = g.status; break; }
      }
      if (status === "FAILED") {
        await setStatus("failed", txHash);
        return sendJson(res, 422, { error: "The starter pack transfer failed on Testnet." });
      }
      if (status === "SUCCESS") await setStatus("sent", txHash);
      return sendJson(res, 200, { tx_hash: txHash, status: status === "SUCCESS" ? "sent" : "pending", amount_usdc: "100", label: PACK_LABEL });
    } catch {
      let recorded = true;
      try {
        const cur = (await sbSelect(fetchImpl, config, "me_starter_packs", "select=tx_hash,status&google_user_id=eq." + sub + "&limit=1"))[0] as Record<string, unknown> | undefined;
        recorded = Boolean(cur && typeof cur.tx_hash === "string");
        if (!recorded && cur && cur.status === "reserved") {
          await sbPatchReturning(fetchImpl, config, "me_starter_packs", "google_user_id=eq." + sub + "&status=eq.reserved", { status: "failed", updated_at: new Date(now()).toISOString() });
        }
      } catch {
        recorded = true;
      }
      if (recorded) return sendJson(res, 202, { status: "pending", label: PACK_LABEL });
      return sendJson(res, 502, { error: "Starter pack failed." });
    } finally {
      seed.fill(0);
    }
  };
}

/** The distributor public key is configured alongside its secret; a signature that does not verify
 * against it means the pair does not match, and nothing is submitted. */
function distributorFromEnv(env: Record<string, string | undefined>): { pub: string; raw: Uint8Array } | null {
  const pub = env.ME_DISTRIBUTOR_PUBLIC;
  const raw = decodeStellarPublicKey(pub);
  return raw && typeof pub === "string" ? { pub, raw } : null;
}

export default createStarterPackHandler();
