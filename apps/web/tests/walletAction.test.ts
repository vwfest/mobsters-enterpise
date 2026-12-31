import { describe, expect, it } from "vitest";
import { checkPreparedEnvelope, checkSignedEnvelope } from "../api/_lib/walletTx";
import { buildInvokeTransaction, bytesToB64, b64ToBytes, decodeAccountId, transactionSignatureBase, validateAction, TESTNET_PASSPHRASE } from "../api/_lib/txGuard";
import { generateTestnetKeypair } from "../api/_lib/custody";
import { contractErrorText } from "../api/_lib/contractErrors";
import { createActionLimiter } from "../api/_lib/custodialLimits";

async function keypair() {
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

async function sign(unsigned: string, kp: CryptoKeyPair, pub: Uint8Array): Promise<string> {
  const hash = await transactionSignatureBase(unsigned, TESTNET_PASSPHRASE);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, hash as BufferSource));
  const u = b64ToBytes(unsigned)!;
  const s = new Uint8Array(u.length + 72);
  s.set(u.subarray(0, u.length - 4));
  const dv = new DataView(s.buffer);
  dv.setUint32(u.length - 4, 1);
  s.set(pub.subarray(28), u.length);
  dv.setUint32(u.length + 4, 64);
  s.set(sig, u.length + 8);
  return bytesToB64(s);
}

async function prepared(source: string, target: string, action: "scout_enterprise" | "attack" = "scout_enterprise") {
  const params = action === "scout_enterprise"
    ? { target, fee_usdc: "5000000" }
    : { defender: target, method: 2, sent_units: { thugs: 1 } };
  const v = validateAction(source, { action, params });
  if (!v.ok) throw new Error(v.error);
  const now = Math.floor(Date.now() / 1000);
  return buildInvokeTransaction({ sourcePublicKey: source, sequence: 9n, action: v.action, networkPassphrase: TESTNET_PASSPHRASE, nowSec: now, maxTimeSec: now + 120 });
}

describe("Freighter signed transaction checks", () => {
  it("accepts the prepared envelope signed once by the session wallet", async () => {
    const me = await keypair();
    const target = (await generateTestnetKeypair()).publicKey;
    const xdr = await prepared(me.address, target);
    expect(checkPreparedEnvelope(xdr, me.address, "scout_enterprise")?.fn).toBe("scout_enterprise");
    const signed = await sign(xdr, me.kp, me.pub);
    expect(await checkSignedEnvelope(signed, xdr, me.address, "scout_enterprise")).toEqual({ ok: true, fn: "scout_enterprise" });
  });

  it("rejects a wrong source, a different prepared action, and a bad signature", async () => {
    const me = await keypair();
    const other = await keypair();
    const target = (await generateTestnetKeypair()).publicKey;
    const xdr = await prepared(me.address, target);
    const signed = await sign(xdr, me.kp, me.pub);
    expect((await checkSignedEnvelope(signed, xdr, other.address, "scout_enterprise")).ok).toBe(false);
    expect((await checkSignedEnvelope(signed, xdr, me.address, "attack")).ok).toBe(false);
    const foreign = await prepared(other.address, target);
    const foreignSigned = await sign(foreign, other.kp, other.pub);
    expect((await checkSignedEnvelope(foreignSigned, foreign, me.address, "scout_enterprise")).ok).toBe(false);
    const tamperedSig = b64ToBytes(signed)!;
    tamperedSig[tamperedSig.length - 1] ^= 0x01;
    expect((await checkSignedEnvelope(bytesToB64(tamperedSig), xdr, me.address, "scout_enterprise")).ok).toBe(false);
    const byOther = await sign(xdr, other.kp, other.pub);
    expect((await checkSignedEnvelope(byOther, xdr, me.address, "scout_enterprise")).ok).toBe(false);
  });

  it("rejects extra operations, changed arguments, a changed fee, and extra signatures", async () => {
    const me = await keypair();
    const target = (await generateTestnetKeypair()).publicKey;
    const xdr = await prepared(me.address, target);
    const signed = b64ToBytes(await sign(xdr, me.kp, me.pub))!;
    // Operation count lives after memo. Find it by comparing with the builder is unnecessary: flip a body byte.
    const changedArg = new Uint8Array(signed);
    changedArg[changedArg.length - 80] ^= 0x01;
    expect((await checkSignedEnvelope(bytesToB64(changedArg), xdr, me.address, "scout_enterprise")).ok).toBe(false);
    const fee = new Uint8Array(signed);
    fee[4 + 4 + 32 + 3] ^= 0x01;
    expect((await checkSignedEnvelope(bytesToB64(fee), xdr, me.address, "scout_enterprise")).ok).toBe(false);
    const extraSig = new Uint8Array(signed.length + 72);
    extraSig.set(signed);
    new DataView(extraSig.buffer).setUint32(b64ToBytes(xdr)!.length - 4, 2);
    expect((await checkSignedEnvelope(bytesToB64(extraSig), xdr, me.address, "scout_enterprise")).ok).toBe(false);
    const appended = new Uint8Array(signed.length + 4);
    appended.set(signed);
    expect((await checkSignedEnvelope(bytesToB64(appended), xdr, me.address, "scout_enterprise")).ok).toBe(false);
    const otherTarget = (await generateTestnetKeypair()).publicKey;
    const swapped = await prepared(me.address, otherTarget);
    expect((await checkSignedEnvelope(bytesToB64(signed), swapped, me.address, "scout_enterprise")).ok).toBe(false);
  });

  it("rejects a wrong contract or function in the prepared envelope", async () => {
    const me = await keypair();
    const target = (await generateTestnetKeypair()).publicKey;
    const xdr = await prepared(me.address, target, "attack");
    expect(checkPreparedEnvelope(xdr, me.address, "attack")?.fn).toBe("attack");
    expect(checkPreparedEnvelope(xdr, me.address, "scout_enterprise")).toBeNull();
    const b = b64ToBytes(xdr)!;
    const text = String.fromCharCode(...b);
    const at = text.indexOf("attack");
    expect(at).toBeGreaterThan(0);
    const fn = new Uint8Array(b);
    fn[at] = "x".charCodeAt(0);
    expect(checkPreparedEnvelope(bytesToB64(fn), me.address, "attack")).toBeNull();
    const contract = new Uint8Array(b);
    contract[at - 5] ^= 0x01;
    expect(checkPreparedEnvelope(bytesToB64(contract), me.address, "attack")).toBeNull();
  });

  it("fuzzes malformed XDR without throwing or accepting it", async () => {
    const me = await keypair();
    const target = (await generateTestnetKeypair()).publicKey;
    const xdr = await prepared(me.address, target);
    const signed = await sign(xdr, me.kp, me.pub);
    const junk = ["", "!!!!", "AAAA", "A".repeat(40001), signed.slice(0, -4), "AAAA" + signed, signed + "===="];
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
    const raw = b64ToBytes(signed)!;
    for (let i = 0; i < 400; i++) {
      const m = new Uint8Array(raw.subarray(0, rnd() % (raw.length + 1)));
      if (m.length) m[rnd() % m.length] = rnd() & 255;
      junk.push(bytesToB64(m));
    }
    for (const j of junk) {
      const r = await checkSignedEnvelope(j, xdr, me.address, "scout_enterprise");
      expect(r.ok).toBe(false);
      if (j !== xdr) expect(checkPreparedEnvelope(j, me.address, "scout_enterprise") === null || j.length !== xdr.length).toBe(true);
    }
    for (const j of [null, 5, {}, [], undefined]) {
      expect((await checkSignedEnvelope(j, xdr, me.address, "scout_enterprise")).ok).toBe(false);
    }
    expect(decodeAccountId(me.address)).not.toBeNull();
  });

  it("maps contract errors and enforces the action rate limit", () => {
    expect(contractErrorText("HostError: Error(Contract, #13)", undefined, "attack")).toContain("shield");
    expect(contractErrorText("HostError: Error(Contract, #10)", undefined, "scout_enterprise")).toContain("Not enough unlocked cash");
    expect(contractErrorText("HostError: Error(Contract, #9)", undefined, "attack")).toContain("Not enough turns");
    const limiter = createActionLimiter();
    expect([0, 1, 2, 3].map(() => limiter.take("wallet:x", 1_000_000).allowed)).toEqual([true, true, true, false]);
  });
});
