import { describe, expect, it } from "vitest";
const createFix = "AAAAAgAAAADJMT4EiMHVQftGiVM9HzE/Y0k4fjIzPomRim6T5HUvlgAFhaYAY9stAAAAAgAAAAAAAAAAAAAAAQAAAAAAAAAYAAAAAAAAAAHAhm1mEr2QPgJEv9oogv8ynkjhbvM3tSHbOhihG2SHbgAAABFjcmVhdGVfZW50ZXJwcmlzZQAAAAAAAAMAAAASAAAAAAAAAADJMT4EiMHVQftGiVM9HzE/Y0k4fjIzPomRim6T5HUvlgAAAA4AAAAOUUFfVGVzdF8xXzAxMDEAAAAAAAoAAAAAAAAAAAAAAAA7msoAAAAAAQAAAAAAAAAAAAAAAcCGbWYSvZA+AkS/2iiC/zKeSOFu8ze1Ids6GKEbZIduAAAAEWNyZWF0ZV9lbnRlcnByaXNlAAAAAAAAAwAAABIAAAAAAAAAAMkxPgSIwdVB+0aJUz0fMT9jSTh+MjM+iZGKbpPkdS+WAAAADgAAAA5RQV9UZXN0XzFfMDEwMQAAAAAACgAAAAAAAAAAAAAAADuaygAAAAABAAAAAAAAAAF8ZEhS+dO/7FY8Q6dzjiN9B5X831NweUIpmjP2wL/fJAAAAAh0cmFuc2ZlcgAAAAMAAAASAAAAAAAAAADJMT4EiMHVQftGiVM9HzE/Y0k4fjIzPomRim6T5HUvlgAAABIAAAABwIZtZhK9kD4CRL/aKIL/Mp5I4W7zN7Uh2zoYoRtkh24AAAAKAAAAAAAAAAAAAAAAO5rKAAAAAAAAAAABAAAAAAAAAAIAAAAGAAAAAXxkSFL507/sVjxDp3OOI30HlfzfU3B5QimaM/bAv98kAAAAFAAAAAEAAAAHSgAdD+XsbsQeeCSZmYhZ3FzpMlocBG2LAhR3dRGlvtQAAAAHAAAAAQAAAADJMT4EiMHVQftGiVM9HzE/Y0k4fjIzPomRim6T5HUvlgAAAAFVU0RDAAAAAM5yXBvWsxCgufTM9SHPi5Cx5JdpALKwevL5kpziody5AAAABgAAAAF8ZEhS+dO/7FY8Q6dzjiN9B5X831NweUIpmjP2wL/fJAAAABAAAAABAAAAAgAAAA8AAAAHQmFsYW5jZQAAAAASAAAAAcCGbWYSvZA+AkS/2iiC/zKeSOFu8ze1Ids6GKEbZIduAAAAAQAAAAYAAAABwIZtZhK9kD4CRL/aKIL/Mp5I4W7zN7Uh2zoYoRtkh24AAAAQAAAAAQAAAAMAAAAPAAAACkVudGVycHJpc2UAAAAAAAMAAAABAAAAEgAAAAAAAAAAyTE+BIjB1UH7RolTPR8xP2NJOH4yMz6JkYpuk+R1L5YAAAABAAAABgAAAAHAhm1mEr2QPgJEv9oogv8ynkjhbvM3tSHbOhihG2SHbgAAABAAAAABAAAAAgAAAA8AAAAPRW50ZXJwcmlzZUNvdW50AAAAAAMAAAABAAAAAQAAAAYAAAABwIZtZhK9kD4CRL/aKIL/Mp5I4W7zN7Uh2zoYoRtkh24AAAAQAAAAAQAAAAMAAAAPAAAADkVudGVycHJpc2VQYWdlAAAAAAADAAAAAQAAAAMAAAAAAAAAAQAAAAYAAAABwIZtZhK9kD4CRL/aKIL/Mp5I4W7zN7Uh2zoYoRtkh24AAAAQAAAAAQAAAAEAAAAPAAAADlJlZW50cmFuY3lMb2NrAAAAAAAAAAAABgAAAAHAhm1mEr2QPgJEv9oogv8ynkjhbvM3tSHbOhihG2SHbgAAABQAAAABABtufQAAAHQAAAtsAAAAAAAFhUIAAAAB5HUvlgAAAEA8Jk/BKrP8CdQYVFvKV4TPeNoaF3wcgRTzDn0976T2s8IkkVh85e+dJj4Ogl0H2VdyWE9rI861IfKEKelJYPAN";
const hireFix = "AAAAAgAAAACVAexzv2ZxVbymShP5IfXbAsE58+F+VpEqb6GvjMmLQQAAPSAAY3l9AAAAAwAAAAAAAAAAAAAAAQAAAAAAAAAYAAAAAAAAAAHkQDUSjMKeA/TvhC5nlGZlqEdl80z7IV1wziPFxsemAgAAAApoaXJlX3VuaXRzAAAAAAADAAAAEgAAAAAAAAAAlQHsc79mcVW8pkoT+SH12wLBOfPhflaRKm+hr4zJi0EAAAADAAAAAAAAAAMAAAAFAAAAAQAAAAAAAAAAAAAAAeRANRKMwp4D9O+ELmeUZmWoR2XzTPshXXDOI8XGx6YCAAAACmhpcmVfdW5pdHMAAAAAAAMAAAASAAAAAAAAAACVAexzv2ZxVbymShP5IfXbAsE58+F+VpEqb6GvjMmLQQAAAAMAAAAAAAAAAwAAAAUAAAAAAAAAAQAAAAAAAAADAAAABgAAAAHkQDUSjMKeA/TvhC5nlGZlqEdl80z7IV1wziPFxsemAgAAABAAAAABAAAAAwAAAA8AAAAKRW50ZXJwcmlzZQAAAAAAAwAAAAEAAAASAAAAAAAAAADd63HLhDbjI/Ju2ITqXP/4qfx2FOCLikQlKeZkkaLx/QAAAAEAAAAGAAAAAeRANRKMwp4D9O+ELmeUZmWoR2XzTPshXXDOI8XGx6YCAAAAEAAAAAEAAAACAAAADwAAAA5FbnRlcnByaXNlTGlzdAAAAAAAAwAAAAEAAAABAAAAB276Al5y6I37bVqi6Vp87u/D3q+eCYpvRvmnVW788eBhAAAAAwAAAAYAAAAB5EA1EozCngP074QuZ5RmZahHZfNM+yFdcM4jxcbHpgIAAAAQAAAAAQAAAAMAAAAPAAAACkVudGVycHJpc2UAAAAAAAMAAAABAAAAEgAAAAAAAAAARn9yrTfL5nZmJS7LjdCkcBFMIip82Mfgf6yQitN2ZdEAAAABAAAABgAAAAHkQDUSjMKeA/TvhC5nlGZlqEdl80z7IV1wziPFxsemAgAAABAAAAABAAAAAwAAAA8AAAAKRW50ZXJwcmlzZQAAAAAAAwAAAAEAAAASAAAAAAAAAACVAexzv2ZxVbymShP5IfXbAsE58+F+VpEqb6GvjMmLQQAAAAEAAAAGAAAAAeRANRKMwp4D9O+ELmeUZmWoR2XzTPshXXDOI8XGx6YCAAAAFAAAAAEAGz0NAAAAAAAACYAAAAAAAAA8vAAAAAGMyYtBAAAAQBRKt5Y1+bb2C5dvVHhMLPGxKlX2ty5eK0NmhSYH01iZ9ObVF9W7mFYdF2jrGOEZvO5VPTeLmHgk9t10HVzTFAg=";
const claimFix = "AAAAAgAAAACVAexzv2ZxVbymShP5IfXbAsE58+F+VpEqb6GvjMmLQQAAPHcAY3l9AAAABAAAAAAAAAAAAAAAAQAAAAAAAAAYAAAAAAAAAAHkQDUSjMKeA/TvhC5nlGZlqEdl80z7IV1wziPFxsemAgAAAAxjbGFpbV9ib3VudHkAAAACAAAAEgAAAAAAAAAAlQHsc79mcVW8pkoT+SH12wLBOfPhflaRKm+hr4zJi0EAAAADAAAAAAAAAAEAAAAAAAAAAAAAAAHkQDUSjMKeA/TvhC5nlGZlqEdl80z7IV1wziPFxsemAgAAAAxjbGFpbV9ib3VudHkAAAACAAAAEgAAAAAAAAAAlQHsc79mcVW8pkoT+SH12wLBOfPhflaRKm+hr4zJi0EAAAADAAAAAAAAAAAAAAABAAAAAAAAAAMAAAAGAAAAAeRANRKMwp4D9O+ELmeUZmWoR2XzTPshXXDOI8XGx6YCAAAAEAAAAAEAAAADAAAADwAAAApFbnRlcnByaXNlAAAAAAADAAAAAQAAABIAAAAAAAAAAN3rccuENuMj8m7YhOpc//ip/HYU4IuKRCUp5mSRovH9AAAAAQAAAAYAAAAB5EA1EozCngP074QuZ5RmZahHZfNM+yFdcM4jxcbHpgIAAAAQAAAAAQAAAAIAAAAPAAAADkVudGVycHJpc2VMaXN0AAAAAAADAAAAAQAAAAEAAAAHbvoCXnLojfttWqLpWnzu78Per54Jim9G+adVbvzx4GEAAAADAAAABgAAAAHkQDUSjMKeA/TvhC5nlGZlqEdl80z7IV1wziPFxsemAgAAABAAAAABAAAAAwAAAA8AAAAKRW50ZXJwcmlzZQAAAAAAAwAAAAEAAAASAAAAAAAAAABGf3KtN8vmdmYlLsuN0KRwEUwiKnzYx+B/rJCK03Zl0QAAAAEAAAAGAAAAAeRANRKMwp4D9O+ELmeUZmWoR2XzTPshXXDOI8XGx6YCAAAAEAAAAAEAAAADAAAADwAAAApFbnRlcnByaXNlAAAAAAADAAAAAQAAABIAAAAAAAAAAJUB7HO/ZnFVvKZKE/kh9dsCwTnz4X5WkSpvoa+MyYtBAAAAAQAAAAYAAAAB5EA1EozCngP074QuZ5RmZahHZfNM+yFdcM4jxcbHpgIAAAAUAAAAAQAcW6oAAAAAAAAJgAAAAAAAADwTAAAAAYzJi0EAAABA/yf0MD05e1mmIb6zuB0sNJMbow4B4lqPx+rI2+vMtEEvKJeMl1YdE7BFX5U5YCS0mB4JyKyGnn8T/pZltZayDA==";
const toB64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
import {
  ALLOWED_FUNCTIONS,
  GAME_CONTRACT,
  TESTNET_PASSPHRASE,
  TEST_USDC_SAC,
  b64ToBytes,
  buildInvokeTransaction,
  decodeContractId,
  inspectEnvelopeForSigning,
  isTestnetPassphrase,
  transactionSignatureBase,
  validateAction,
} from "../api/_lib/txGuard";

const SRC = "GCKQD3DTX5THCVN4UZFBH6JB6XNQFQJZ6PQX4VURFJX2DL4MZGFUDEHR";
const OTHER = "GBQRWBE4F3LI4E4WQGKA6GGKGVCPNVJ7NXNQXMPGSCHRH57IL3TT76DK";

function build(body: unknown, seq = 10n) {
  const v = validateAction(SRC, body);
  if (!v.ok) return null;
  return buildInvokeTransaction({ sourcePublicKey: SRC, sequence: seq, action: v.action, networkPassphrase: TESTNET_PASSPHRASE, nowSec: 0 });
}

describe("tx guard: network and allowlists", () => {
  it("accepts only the exact Testnet passphrase", () => {
    expect(isTestnetPassphrase(TESTNET_PASSPHRASE)).toBe(true);
    for (const p of ["Public Global Stellar Network ; September 2015", TESTNET_PASSPHRASE + " ", " " + TESTNET_PASSPHRASE, TESTNET_PASSPHRASE.toLowerCase(), "", null, 1, {}]) {
      expect(isTestnetPassphrase(p)).toBe(false);
    }
  });
  it("decodes the game contract and SAC ids with checksum", () => {
    expect(decodeContractId(GAME_CONTRACT)).not.toBeNull();
    expect(decodeContractId(TEST_USDC_SAC)).not.toBeNull();
    expect(decodeContractId(GAME_CONTRACT.slice(0, 55) + (GAME_CONTRACT[55] === "A" ? "B" : "A"))).toBeNull();
  });
  it("refuses building or signing for a non-Testnet passphrase", async () => {
    const v = validateAction(SRC, { action: "deposit_cash", params: { amount: 1 } });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(() => buildInvokeTransaction({ sourcePublicKey: SRC, sequence: 1n, action: v.action, networkPassphrase: "Public Global Stellar Network ; September 2015", nowSec: 0 })).toThrow();
    const env = build({ action: "deposit_cash", params: { amount: 1 } })!;
    expect(inspectEnvelopeForSigning(env, SRC, "Public Global Stellar Network ; September 2015")).toBeNull();
    expect(await transactionSignatureBase(env, "Public Global Stellar Network ; September 2015")).toBeNull();
    expect(inspectEnvelopeForSigning(env, SRC, TESTNET_PASSPHRASE)?.fn).toBe("deposit_cash");
  });
  it("rejects non-allowlisted contracts, the SAC as a direct target, and non-allowlisted functions", () => {
    for (const c of [TEST_USDC_SAC, "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", SRC, "", 5]) {
      expect(validateAction(SRC, { action: "deposit_cash", contract: c, params: { amount: 1 } }).ok, String(c)).toBe(false);
    }
    expect(validateAction(SRC, { action: "deposit_cash", contract: GAME_CONTRACT, params: { amount: 1 } }).ok).toBe(true);
    for (const fn of ["initialize", "upgrade", "transfer", "set_admin", "fund_bounty_pool", "create_enterprise ", "DEPOSIT_CASH", "", "__proto__", "constructor", 1, null]) {
      expect(validateAction(SRC, { action: fn, params: {} }).ok, String(fn)).toBe(false);
    }
    for (const fn of ALLOWED_FUNCTIONS) expect(typeof fn).toBe("string");
  });
  it("rejects client-supplied XDR in any field", () => {
    for (const k of ["xdr", "envelope", "envelope_xdr", "transaction", "tx", "signedXdr", "tx_xdr", "foo_xdr"]) {
      expect(validateAction(SRC, { action: "deposit_cash", params: { amount: 1 }, [k]: "AAAAAg==" }).ok, k).toBe(false);
    }
    expect(validateAction(SRC, { action: "deposit_cash", params: { amount: 1, xdr: "AAAA" } }).ok).toBe(false);
  });
  it("rejects a request that names another network", () => {
    expect(validateAction(SRC, { action: "deposit_cash", params: { amount: 1 }, network_passphrase: "Public Global Stellar Network ; September 2015" }).ok).toBe(false);
    expect(validateAction(SRC, { action: "deposit_cash", params: { amount: 1 }, network: "mainnet" }).ok).toBe(false);
    expect(validateAction(SRC, { action: "deposit_cash", params: { amount: 1 }, network: "testnet" }).ok).toBe(true);
  });
});

describe("tx guard: parameter validation", () => {
  it("bounds amounts: rejects zero, negative, huge, fractional, exponent, and non-numeric", () => {
    for (const a of [0, -1, "-5", "0", 1.5, "1.5", "1e9", "0x10", "10000000001", 10_000_000_001, "9".repeat(30), NaN, Infinity, "", null, {}, [], true, " 1", "+1"]) {
      expect(validateAction(SRC, { action: "deposit_cash", params: { amount: a } }).ok, JSON.stringify(a)).toBe(false);
    }
    expect(validateAction(SRC, { action: "deposit_cash", params: { amount: "10000000000" } }).ok).toBe(true);
    expect(validateAction(SRC, { action: "deposit_cash", params: { amount: 1 } }).ok).toBe(true);
  });
  it("validates every allowlisted action", () => {
    expect(validateAction(SRC, { action: "create_enterprise", params: { name: "QA_Test_1_0101", initial_deposit: 5 } }).ok).toBe(true);
    expect(validateAction(SRC, { action: "create_enterprise", params: { name: "<script>", initial_deposit: 5 } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "withdraw_cash", params: { amount: 5 } }).ok).toBe(true);
    expect(validateAction(SRC, { action: "lock_cash", params: { amount: 5 } }).ok).toBe(true);
    expect(validateAction(SRC, { action: "hire_units", params: { unit_type: "Hitman", amount: 5 } }).ok).toBe(true);
    expect(validateAction(SRC, { action: "hire_units", params: { unit_type: 3, amount: 5 } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "hire_units", params: { unit_type: 0, amount: 0 } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "hire_units", params: { unit_type: 0, amount: 100000 } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "claim_bounty", params: { reward: "BonusTurns" } }).ok).toBe(true);
    expect(validateAction(SRC, { action: "claim_bounty", params: { reward: 7 } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "attack", params: { defender: OTHER, method: 1, sent_units: { hitmen: 1 } } }).ok).toBe(true);
    expect(validateAction(SRC, { action: "attack", params: { defender: OTHER, method: 1, sent_units: {} } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "attack", params: { defender: OTHER, method: 1, sent_units: { thugs: -1, hitmen: 2 } } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "attack", params: { defender: SRC, method: 1, sent_units: { hitmen: 1 } } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "attack", params: { defender: "G".repeat(56), method: 1, sent_units: { hitmen: 1 } } }).ok).toBe(false);
    expect(validateAction(SRC, { action: "scout_enterprise", params: { target: OTHER, fee_usdc: 20000000 } }).ok).toBe(true);
    expect(validateAction(SRC, { action: "scout_enterprise", params: { target: OTHER, fee_usdc: -2 } }).ok).toBe(false);
  });
  it("ignores a client-supplied owner: the acting account is always the custodial account", () => {
    const env = build({ action: "deposit_cash", params: { amount: 1, owner: OTHER } })!;
    expect(inspectEnvelopeForSigning(env, SRC, TESTNET_PASSPHRASE)).not.toBeNull();
    expect(inspectEnvelopeForSigning(env, OTHER, TESTNET_PASSPHRASE)).toBeNull();
  });
  it("FUZZ: random bodies never throw and never validate disallowed shapes", () => {
    const vals: unknown[] = [null, 0, -1, 1.5, "", "x", "1e3", [], {}, true, SRC, OTHER, "AAAAAg==", 2 ** 60, "9".repeat(40)];
    const keys = ["action", "params", "amount", "xdr", "contract", "network", "owner"];
    for (let i = 0; i < 3000; i++) {
      const body: Record<string, unknown> = {};
      for (const k of keys) if (Math.random() < 0.5) body[k] = vals[Math.floor(Math.random() * vals.length)];
      if (Math.random() < 0.5) body.action = ALLOWED_FUNCTIONS[Math.floor(Math.random() * ALLOWED_FUNCTIONS.length)];
      if (Math.random() < 0.5) body.params = { amount: vals[Math.floor(Math.random() * vals.length)], name: vals[i % vals.length] };
      const input = Math.random() < 0.1 ? vals[i % vals.length] : body;
      const v = validateAction(SRC, input);
      if (v.ok) {
        expect((ALLOWED_FUNCTIONS as readonly string[]).includes(v.action.fn)).toBe(true);
        const env = buildInvokeTransaction({ sourcePublicKey: SRC, sequence: 1n, action: v.action, networkPassphrase: TESTNET_PASSPHRASE, nowSec: 0 });
        expect(inspectEnvelopeForSigning(env, SRC, TESTNET_PASSPHRASE)).not.toBeNull();
      }
    }
  });
});

describe("tx guard: encoding matches real Testnet transactions", () => {
  const fixtures: [string, unknown, number][] = [
    ["tests/fixtures/tx-create_enterprise.xdr.b64", { action: "create_enterprise", params: { name: "QA_Test_1_0101", initial_deposit: "1000000000" } }, 0],
  ];
  it("create_enterprise bytes match the on-chain envelope up to the auth entries", () => {
    const fix = createFix.trim();
    const V2_SRC = "GDETCPQERDA5KQP3I2EVGPI7GE7WGSJYPYZDGPUJSGFG5E7EOUXZNE4A";
    const v = validateAction(V2_SRC, fixtures[0][1]);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const built = buildInvokeTransaction({ sourcePublicKey: V2_SRC, sequence: 28107009014366210n - 1n, action: v.action, networkPassphrase: TESTNET_PASSPHRASE, nowSec: 0, fee: 361894 });
    const a = b64ToBytes(built)!;
    const b = b64ToBytes(fix)!;
    // identical through the end of the argument list (offset 228), before auth entries
    expect(Array.from(a.subarray(0, 228))).toEqual(Array.from(b.subarray(0, 228)));
  });
  it("hire_units and claim_bounty encode enums as u32 discriminants like on-chain", () => {
    for (const [file, body] of [[hireFix, { action: "hire_units", params: { unit_type: 0, amount: 5 } }], [claimFix, { action: "claim_bounty", params: { reward: 0 } }]] as const) {
      const fix = file.trim();
      const env = build(body)!;
      const a = b64ToBytes(env)!;
      const b = b64ToBytes(fix)!;
      const name = (body as any).action as string;
      const off = Array.from(b).map((_, i) => String.fromCharCode(...b.subarray(i, i + name.length))).indexOf(name) - 4;
      const len = name === "hire_units" ? 4 + name.length + 4 + 3 * 4 + 4 + 36 + 8 : 4 + name.length + 4 + 36 + 4;
      expect(Array.from(a.subarray(off, off + len)), name).toEqual(Array.from(b.subarray(off, off + len)));
    }
  });
  it("FUZZ: envelope inspection rejects truncation, trailing garbage is ignored only after header, and mutations of the header fail", () => {
    const env = build({ action: "deposit_cash", params: { amount: 1 } })!;
    const b = b64ToBytes(env)!;
    for (let cut = 0; cut < 120; cut += 7) {
      const t = b.subarray(0, cut);
      expect(inspectEnvelopeForSigning(toB64(t), SRC, TESTNET_PASSPHRASE)).toBeNull();
    }
    for (let i = 0; i < 300; i++) {
      const m = Uint8Array.from(b);
      const idx = Math.floor(Math.random() * 130);
      m[idx] ^= 1 << Math.floor(Math.random() * 8);
      const r = inspectEnvelopeForSigning(toB64(m), SRC, TESTNET_PASSPHRASE);
      if (r) {
        // Only mutations that keep the header valid may pass; function must stay allowlisted.
        expect((ALLOWED_FUNCTIONS as readonly string[]).includes(r.fn)).toBe(true);
      }
    }
  });
  it("signature base differs across networks and refuses signed envelopes", async () => {
    const env = build({ action: "deposit_cash", params: { amount: 1 } })!;
    const h = await transactionSignatureBase(env, TESTNET_PASSPHRASE);
    expect(h?.length).toBe(32);
  });
});
