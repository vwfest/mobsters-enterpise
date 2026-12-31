import { describe, expect, it } from "vitest";
import { createCustodialHandler } from "../api/custodial";
import { readPublicRivals } from "../api/_lib/hireState";
import { rivalId, rivalKey, resolveRival } from "../api/_lib/rivalTargets";
import { encryptSeed, generateTestnetKeypair } from "../api/_lib/custody";
import { issueGoogleSession } from "../api/_lib/googleJwt";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { bytesToB64, decodeAccountId, validateAction } from "../api/_lib/txGuard";
import { applyLiveRivals, liveRivalTarget, parseLiveRivals } from "../src/engine/liveRivals";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";

const ENV = { SUPABASE_URL: "https://hihzwgdplltwpzdnzvaa.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", ME_CUSTODY_KEY: "custody-test-key-0123456789abcdef0123456789" };
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u64 = (n: number) => [...u32(0), ...u32(n)];
const str = (s: string, t = 14) => {
  const b = [...new TextEncoder().encode(s)];
  return [...u32(t), ...u32(b.length), ...b, ...Array((4 - b.length % 4) % 4).fill(0)];
};
const map = (fields: Record<string, number[]>) => [
  ...u32(17), ...u32(1), ...u32(Object.keys(fields).length),
  ...Object.entries(fields).flatMap(([k, v]) => [...str(k, 15), ...v]),
];
const b64 = (a: number[]) => bytesToB64(new Uint8Array(a));

async function setup() {
  const me = await generateTestnetKeypair();
  const other = await generateTestnetKeypair();
  const removed = await generateTestnetKeypair();
  const sub = "11111111-2222-4333-8444-555555555555";
  const enc = (await encryptSeed(ENV, sub, me.seed))!;
  const account = { google_user_id: sub, public_key: me.publicKey, ...enc, funded_at: new Date().toISOString() };
  const now = Date.now();
  const sec = Math.floor(now / 1000);
  let round = 1;
  const people = [
    { owner: me.publicKey, name: "My Syndicate" },
    { owner: other.publicKey, name: "Crimson Cartel" },
  ];
  const calls: { url: string; method?: string }[] = [];
  const attacks: string[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (u.hostname === "horizon-testnet.stellar.org") return Response.json({ sequence: "100" });
    if (u.hostname === "soroban-testnet.stellar.org") {
      const b = JSON.parse(String(init?.body));
      calls.push({ url, method: b.method });
      if (b.method !== "simulateTransaction") throw new Error("unexpected chain write");
      const tx = String(b.params.transaction);
      const raw = atob(tx);
      let xdr: string | null = null;
      if (raw.includes("list_enterprises")) {
        xdr = b64([...u32(16), ...u32(1), ...u32(people.length), ...people.flatMap(p => map({
          owner: [...u32(18), ...u32(0), ...u32(0), ...decodeAccountId(p.owner)!],
          name: str(p.name),
          round_id: [...u32(3), ...u32(round)],
          protection_until: [...u32(5), ...u64(sec + 3600)],
          settled: [...u32(0), ...u32(0)],
          wins: [...u32(3), ...u32(0)],
          losses: [...u32(3), ...u32(0)],
          rank_tier: [...u32(3), ...u32(1)],
        }))]);
      } else if (raw.includes("get_config")) {
        xdr = b64(map({ round_id: [...u32(3), ...u32(round)], round_end: [...u32(5), ...u64(sec + 3 * 86400)] }));
      } else {
        attacks.push(tx);
        return Response.json({ result: { error: "HostError: Error(Contract, #13)" } });
      }
      return Response.json({ result: { latestLedger: 100, results: [{ xdr }] } });
    }
    calls.push({ url });
    if (u.pathname.endsWith("/me_custodial_accounts")) return Response.json([account]);
    if (u.pathname.endsWith("/me_usernames")) return Response.json([{ username: "Stonedstallone", wallet_address: me.publicKey }]);
    return Response.json([]);
  };
  const handler = createCustodialHandler({ env: () => ENV, fetchImpl: fetchImpl as typeof fetch, now: () => now, rateLimiter: createRateLimiter(100000) });
  const cookie = "me_google=" + await issueGoogleSession(ENV, sub, now);
  let n = 0;
  const post = async (action: string, params: Record<string, unknown>) => {
    let status = 0; let body: any;
    const res: ApiResponse = { setHeader() {}, status(c) { status = c; return res; }, json(p) { body = p; }, end() {} };
    await handler({ method: "POST", url: "/api/custodial", headers: { cookie }, body: { action, params, network: "testnet", idempotency_key: "target-test-" + (++n) } } as any, res);
    return { status, body };
  };
  const key = (await rivalKey(ENV))!;
  return { me, other, removed, people, calls, attacks, post, key, now, fetchImpl, setRound: (r: number) => { round = r; } };
}

const contains = (tx: string, address: string) => {
  const bytes = String.fromCharCode(...decodeAccountId(address)!);
  return atob(tx).includes(bytes);
};

describe("opaque live rival targeting", () => {
  it("resolves attack and scout by row id when syndicate name differs from username", async () => {
    const t = await setup();
    const listed = (await readPublicRivals(t.fetchImpl as typeof fetch, async (_f, _m, p) => {
      const r = await t.fetchImpl("https://soroban-testnet.stellar.org", { body: JSON.stringify({ method: "simulateTransaction", params: p }) });
      return (await r.json()).result;
    }, t.me.publicKey, 100n, t.now, t.key))!;
    const rivals = parseLiveRivals(listed.rivals)!;
    expect(rivals).toHaveLength(1);
    expect(rivals[0].name).toBe("Crimson Cartel");
    const id = rivals[0].id;
    expect(id).toBe(await rivalId(t.key, 1, t.other.publicKey));
    expect(JSON.stringify(rivals)).not.toContain(t.other.publicKey);
    expect(JSON.stringify(rivals)).not.toContain(t.me.publicKey);
    const view = applyLiveRivals(getFogOfWarView(createInitialWorld()), rivals);
    expect(liveRivalTarget(view, id)).toBe(id);
    expect(liveRivalTarget(view, "Crimson Cartel")).toBeNull();

    const attack = await t.post("attack", { defender_id: id, method: 2, sent_units: { thugs: 1 } });
    expect(t.attacks).toHaveLength(1);
    expect(contains(t.attacks[0], t.other.publicKey)).toBe(true);
    expect(attack.status).toBe(422);
    const scout = await t.post("scout_enterprise", { target_id: id, fee_usdc: "5000000" });
    expect(t.attacks).toHaveLength(2);
    expect(contains(t.attacks[1], t.other.publicKey)).toBe(true);
    expect(scout.status).toBe(422);
    expect(t.calls.some(c => c.url.includes("/me_usernames"))).toBe(false);
    expect(t.calls.some(c => c.method === "sendTransaction")).toBe(false);
  });

  it("rejects unknown, forged, stale, username, and client-supplied addresses", async () => {
    const t = await setup();
    const id = await rivalId(t.key, 1, t.other.publicKey);
    const bad = [
      "chain-1", "r_" + "A".repeat(22), "Crimson Cartel", "Stonedstallone",
      t.other.publicKey, await rivalId(new Uint8Array(32).fill(7), 1, t.other.publicKey),
      await rivalId(t.key, 1, t.removed.publicKey),
    ];
    for (const value of bad) {
      const a = await t.post("attack", { defender_id: value, method: 2, sent_units: { thugs: 1 } });
      const s = await t.post("scout_enterprise", { target_id: value, fee_usdc: "5000000" });
      expect(a.status).toBe(404);
      expect(s.status).toBe(404);
      expect(a.body.error).toContain("Refresh the Rivals list");
    }
    for (const extra of [{ defender: t.other.publicKey }, { defender_username: "Stonedstallone" }, { address: t.other.publicKey }]) {
      expect((await t.post("attack", { defender_id: id, ...extra, method: 2, sent_units: { thugs: 1 } })).status).toBe(400);
    }
    expect((await t.post("attack", { defender: t.other.publicKey, method: 2, sent_units: { thugs: 1 } })).status).toBe(400);
    expect((await t.post("scout_enterprise", { target_username: "Stonedstallone", fee_usdc: "5000000" })).status).toBe(400);
    t.setRound(2);
    expect((await t.post("attack", { defender_id: id, method: 2, sent_units: { thugs: 1 } })).status).toBe(404);
    t.setRound(1);
    t.people.splice(1, 1);
    expect((await t.post("scout_enterprise", { target_id: id, fee_usdc: "5000000" })).status).toBe(404);
    expect(t.attacks).toHaveLength(0);
  });

  it("never allows self-targeting", async () => {
    const t = await setup();
    const id = await rivalId(t.key, 1, t.me.publicKey);
    expect(await t.post("attack", { defender_id: id, method: 2, sent_units: { thugs: 1 } })).toEqual({ status: 400, body: { error: "Cannot attack yourself." } });
    expect(await t.post("scout_enterprise", { target_id: id, fee_usdc: "5000000" })).toEqual({ status: 400, body: { error: "Cannot scout yourself." } });
    expect(t.attacks).toHaveLength(0);
    const resolved = await resolveRival(id, t.me.publicKey, t.key, 1, new Map([[t.me.publicKey, false]]), "attack");
    expect(resolved.ok).toBe(false);
    expect(validateAction(t.me.publicKey, { action: "attack", params: { defender: t.other.publicKey, method: 2, sent_units: { thugs: 1 } } }).ok).toBe(true);
  });

  it("fuzz: random ids never resolve to an unintended owner", async () => {
    const key = (await rivalKey(ENV))!;
    const owners = new Map<string, boolean>();
    const ids = new Map<string, string>();
    for (let i = 0; i < 5; i++) {
      const owner = "owner-" + i;
      owners.set(owner, false);
      ids.set(await rivalId(key, 1, owner), owner);
    }
    let seed = 123456789;
    const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
    const values: unknown[] = [null, undefined, 1, {}, [], "__proto__", "constructor"];
    for (let i = 0; i < 200; i++) {
      let suffix = "";
      const len = i % 3 === 0 ? next() % 40 : 22;
      for (let j = 0; j < len; j++) suffix += alphabet[next() % alphabet.length];
      values.push((i % 4 === 0 ? "" : "r_") + suffix);
    }
    for (const value of values) {
      for (const viewer of ["viewer", "owner-0"]) {
        const r = await resolveRival(value, viewer, key, 1, owners, "attack");
        if (r.ok) {
          expect(typeof value).toBe("string");
          expect(ids.get(value as string)).toBe(r.address);
          expect(r.address).not.toBe(viewer);
        }
      }
    }
    for (const [id, owner] of ids) {
      expect(await resolveRival(id, "viewer", key, 1, owners, "attack")).toEqual({ ok: true, address: owner });
    }
  });
});
