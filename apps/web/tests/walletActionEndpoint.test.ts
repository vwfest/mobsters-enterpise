import { describe, expect, it } from "vitest";
import { createWalletActionHandler } from "../api/wallet-action";
import { rivalId, rivalKey } from "../api/_lib/rivalTargets";
import { generateTestnetKeypair } from "../api/_lib/custody";
import { deriveKey, issueSessionToken } from "../api/_lib/auth";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { bytesToB64, b64ToBytes, decodeAccountId, transactionSignatureBase, TESTNET_PASSPHRASE } from "../api/_lib/txGuard";

const ENV = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "wallet-action-test-secret-0123456789" };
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

async function signer() {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const payload = new Uint8Array(35);
  payload[0] = 48;
  payload.set(pub, 1);
  let crc = 0;
  for (const b of payload.subarray(0, 33)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  payload[33] = crc & 255;
  payload[34] = crc >> 8;
  const B = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, v = 0, out = "";
  for (const b of payload) {
    v = (v << 8) | b;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += B[(v >> bits) & 31]; }
  }
  if (bits) out += B[(v << (5 - bits)) & 31];
  return { kp, pub, address: out };
}

async function sign(unsigned: string, s: { kp: CryptoKeyPair; pub: Uint8Array }) {
  const hash = await transactionSignatureBase(unsigned, TESTNET_PASSPHRASE);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, s.kp.privateKey, hash as BufferSource));
  const u = b64ToBytes(unsigned)!;
  const out = new Uint8Array(u.length + 72);
  out.set(u.subarray(0, u.length - 4));
  const dv = new DataView(out.buffer);
  dv.setUint32(u.length - 4, 1);
  out.set(s.pub.subarray(28), u.length);
  dv.setUint32(u.length + 4, 64);
  out.set(sig, u.length + 8);
  return bytesToB64(out);
}

async function setup(simError?: string) {
  const me = await signer();
  const rival = await generateTestnetKeypair();
  const now = Date.now();
  const sec = Math.floor(now / 1000);
  const people = [{ owner: me.address, name: "Mine" }, { owner: rival.publicKey, name: "Crimson Cartel" }];
  const sent: string[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (u.hostname === "horizon-testnet.stellar.org") return Response.json({ sequence: "100" });
    if (u.hostname === "soroban-testnet.stellar.org") {
      const b = JSON.parse(String(init?.body));
      if (b.method === "simulateTransaction") {
        const raw = atob(String(b.params.transaction));
        if (raw.includes("list_enterprises")) {
          const xdr = b64([...u32(16), ...u32(1), ...u32(people.length), ...people.flatMap((p) => map({
            owner: [...u32(18), ...u32(0), ...u32(0), ...decodeAccountId(p.owner)!],
            name: str(p.name), round_id: [...u32(3), ...u32(1)], protection_until: [...u32(5), ...u64(sec + 3600)],
            settled: [...u32(0), ...u32(0)], wins: [...u32(3), ...u32(0)], losses: [...u32(3), ...u32(0)], rank_tier: [...u32(3), ...u32(1)],
          }))]);
          return Response.json({ result: { latestLedger: 100, results: [{ xdr }] } });
        }
        if (raw.includes("get_config")) return Response.json({ result: { results: [{ xdr: b64(map({ round_id: [...u32(3), ...u32(1)], round_end: [...u32(5), ...u64(sec + 86400)] })) }] } });
        if (simError) return Response.json({ result: { error: simError } });
        return Response.json({ result: { transactionData: b64([...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0)]), minResourceFee: "1000", results: [{ auth: [] }] } });
      }
      if (b.method === "sendTransaction") { sent.push(String(b.params.transaction)); return Response.json({ result: { status: "PENDING", hash: "ab".repeat(32) } }); }
      if (b.method === "getTransaction") return Response.json({ result: { status: "SUCCESS", returnValue: b64(map({ success: [...u32(0), ...u32(1)], revealed_defense_power: [...u32(5), ...u64(10)], revealed_cash: [...u32(10), ...u32(0), ...u32(0), ...u32(0), ...u32(770000000)] })) } });
    }
    return Response.json([]);
  };
  const handler = createWalletActionHandler({ env: () => ENV, fetchImpl: fetchImpl as typeof fetch, now: () => now, sleep: async () => {}, rateLimiter: createRateLimiter(100000) });
  const cookie = "me_session=" + (await issueSessionToken((await deriveKey(ENV, "session-v1"))!, me.address, now));
  const post = async (body: unknown, c: string | null = cookie) => {
    let status = 0; let out: any;
    const res: ApiResponse = { setHeader() {}, status(code) { status = code; return res; }, json(p) { out = p; }, end() {} };
    await handler({ method: "POST", url: "/api/wallet-action", headers: c ? { cookie: c } : {}, body } as any, res);
    return { status, body: out };
  };
  const id = await rivalId((await rivalKey(ENV))!, 1, rival.publicKey);
  return { me, rival, post, id, sent };
}

describe("wallet action endpoint", () => {
  it("prepares a scout for the session wallet and submits the matching signed envelope", async () => {
    const t = await setup();
    const prep = await t.post({ step: "prepare", action: "scout_enterprise", params: { target_id: t.id, fee_usdc: "5000000" } });
    expect(prep.status).toBe(200);
    expect(JSON.stringify(prep.body)).not.toContain(t.rival.publicKey);
    const signed = await sign(prep.body.xdr, t.me);
    const sub = await t.post({ step: "submit", action: "scout_enterprise", prepared_xdr: prep.body.xdr, approval: prep.body.approval, signed_xdr: signed });
    expect(sub.status).toBe(200);
    expect(sub.body.status).toBe("success");
    expect(sub.body.scout).toEqual({ success: true, defensePower: 10, cash: "770000000" });
    expect(t.sent).toEqual([signed]);
  });

  it("rejects anonymous callers, forged rival ids, raw addresses, and client sources", async () => {
    const t = await setup();
    expect((await t.post({ step: "prepare", action: "scout_enterprise", params: { target_id: t.id, fee_usdc: "5000000" } }, null)).status).toBe(401);
    expect((await t.post({ step: "prepare", action: "scout_enterprise", params: { target_id: "r_" + "A".repeat(22), fee_usdc: "5000000" } })).status).toBe(404);
    expect((await t.post({ step: "prepare", action: "attack", params: { defender: t.rival.publicKey, method: 2, sent_units: { thugs: 1 } } })).status).toBe(400);
    expect((await t.post({ step: "prepare", action: "scout_enterprise", params: { target_id: t.id, target: t.rival.publicKey, fee_usdc: "5000000" } })).status).toBe(400);
    expect((await t.post({ step: "prepare", action: "withdraw_cash", params: {} })).status).toBe(400);
    const fresh = await setup();
    expect((await fresh.post({ step: "prepare", action: "scout_enterprise", source: fresh.rival.publicKey, params: { target_id: fresh.id, fee_usdc: "5000000" } })).status).toBe(400);
    const limited = await setup();
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await limited.post({ step: "prepare", action: "scout_enterprise", params: { target_id: limited.id, fee_usdc: "5000000" } })).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  it("refuses tampered, foreign, or unapproved signed transactions", async () => {
    const t = await setup();
    const prep = await t.post({ step: "prepare", action: "attack", params: { defender_id: t.id, method: 2, sent_units: { thugs: 1 } } });
    expect(prep.status).toBe(200);
    const signed = await sign(prep.body.xdr, t.me);
    const other = await signer();
    const foreign = await sign(prep.body.xdr, other);
    expect((await t.post({ step: "submit", action: "attack", prepared_xdr: prep.body.xdr, approval: prep.body.approval, signed_xdr: foreign })).status).toBe(400);
    expect((await t.post({ step: "submit", action: "attack", prepared_xdr: prep.body.xdr, approval: "forged", signed_xdr: signed })).status).toBe(403);
    const tampered = b64ToBytes(signed)!;
    tampered[60] ^= 1;
    expect((await t.post({ step: "submit", action: "attack", prepared_xdr: prep.body.xdr, approval: prep.body.approval, signed_xdr: bytesToB64(tampered) })).status).toBe(400);
    const fresh = await setup();
    const fp = await fresh.post({ step: "prepare", action: "attack", params: { defender_id: fresh.id, method: 2, sent_units: { thugs: 1 } } });
    expect((await fresh.post({ step: "submit", action: "scout_enterprise", prepared_xdr: fp.body.xdr, approval: fp.body.approval, signed_xdr: await sign(fp.body.xdr, fresh.me) })).status).toBe(403);
    expect(fresh.sent).toEqual([]);
    const codes = [(await t.post({ step: "submit", action: "attack", prepared_xdr: prep.body.xdr, approval: "forged", signed_xdr: signed })).status];
    expect(codes).toEqual([429]);
    expect(t.sent).toEqual([]);
  });

  it("maps simulation errors such as the shield", async () => {
    const t = await setup("HostError: Error(Contract, #13)");
    const prep = await t.post({ step: "prepare", action: "attack", params: { defender_id: t.id, method: 2, sent_units: { thugs: 1 } } });
    expect(prep.status).toBe(422);
    expect(prep.body.error).toContain("shield");
  });
});
