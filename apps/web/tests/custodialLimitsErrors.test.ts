import { describe, expect, it, vi, afterEach } from "vitest";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { CONTRACT_ERRORS, CONTRACT_ERROR_TABLE, contractErrorText, WALLET_FUNDS_ERROR } from "../api/_lib/contractErrors";
import { createActionLimiter, ACTION_BURST, ACTIONS_PER_SECOND, ACTIONS_PER_MIN } from "../api/_lib/custodialLimits";
import { createCustodialHandler } from "../api/custodial";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { issueGoogleSession } from "../api/_lib/googleJwt";
import { decodeContractId, GAME_CONTRACT, TEST_USDC_SAC } from "../api/_lib/txGuard";
import { additionalLockAmount } from "../src/engine/vaultActions";
import { custodialAction } from "../src/engine/custodialClient";

function diagnostic(contract: string, message: string): string {
  const id = decodeContractId(contract)!;
  const text = new TextEncoder().encode(message);
  const out = new Uint8Array(44 + text.length);
  out[11] = 1;
  out.set(id, 12);
  out.set(text, 44);
  let s = "";
  for (const b of out) s += String.fromCharCode(b);
  return btoa(s);
}

afterEach(() => vi.unstubAllGlobals());

describe("contract error table", () => {
  it("matches every error code and name in src/errors.rs", () => {
    const rust: string = readFileSync(new URL("../../../src/errors.rs", import.meta.url), "utf8");
    const body = /pub enum Error\s*\{([\s\S]*?)\n\}/.exec(rust);
    expect(body).not.toBeNull();
    const clean = body![1].replace(/\/\/\/.*$/gm, "").replace(/\/\/.*$/gm, "");
    const parsed: Record<string, string> = {};
    for (const line of clean.split("\n")) {
      if (!line.trim()) continue;
      const m = /^\s*(\w+)\s*=\s*(\d+)\s*,?\s*$/.exec(line);
      expect(m, "unparsed errors.rs line: " + line).not.toBeNull();
      parsed[m![2]] = m![1];
    }
    expect(Object.keys(parsed).length).toBeGreaterThan(0);
    const actual = Object.fromEntries(Object.entries(CONTRACT_ERROR_TABLE).map(([code, e]) => [code, e.name]));
    expect(actual).toEqual(parsed);
    expect(Object.keys(CONTRACT_ERRORS).sort()).toEqual(Object.keys(parsed).sort());
    for (const [code, e] of Object.entries(CONTRACT_ERROR_TABLE)) {
      expect(e.message.length).toBeGreaterThan(0);
      expect(contractErrorText("HostError: Error(Contract, #" + code + ")")).toBe(e.message);
    }
    expect(contractErrorText("HostError: Error(Contract, #99)")).toContain("#99");
  });

  it("distinguishes the token's insufficient balance from the game's error #10", () => {
    const token = diagnostic(TEST_USDC_SAC, "resulting balance is not within the allowed range");
    expect(contractErrorText("HostError: Error(Contract, #10)", [token], "deposit_cash")).toBe(WALLET_FUNDS_ERROR);
    expect(contractErrorText("HostError: Error(Contract, #10)", [token], "create_enterprise")).toBe(WALLET_FUNDS_ERROR);
    expect(contractErrorText("HostError: Error(Contract, #10)", undefined, "deposit_cash")).toBe(WALLET_FUNDS_ERROR);
    const game = diagnostic(GAME_CONTRACT, "resulting balance is not within the allowed range");
    expect(contractErrorText("HostError: Error(Contract, #10)", [game], "withdraw_cash")).toMatch(/unlocked cash in your syndicate vault/);
    expect(contractErrorText("HostError: Error(Contract, #10)", [], "lock_cash")).toMatch(/unlocked cash in your syndicate vault/);
    const missing = diagnostic(TEST_USDC_SAC, "trustline entry is missing");
    expect(contractErrorText("HostError: Error(Contract, #13)", [missing], "deposit_cash")).toMatch(/trustline/);
    expect(contractErrorText("HostError: Error(Contract, #13)", [], "attack")).toMatch(/protected/);
    expect(contractErrorText("HostError: Error(Contract, #13)", [null, 3, "%%%"], "attack")).toMatch(/protected/);
  });
});

describe("per-user action limits", () => {
  it("allows 3 actions in 1 second, rejects the 4th, recovers after 1 second, and isolates users", () => {
    const l = createActionLimiter();
    expect(ACTION_BURST).toBe(3);
    expect(ACTIONS_PER_SECOND).toBe(3);
    for (let i = 0; i < 3; i++) expect(l.take("google:a", i * 10).allowed).toBe(true);
    expect(l.take("google:a", 30)).toEqual({ allowed: false, retryAfterSec: 1 });
    for (let i = 0; i < 3; i++) expect(l.take("google:b", 30).allowed).toBe(true);
    for (let i = 0; i < 3; i++) expect(l.take("wallet:a", 30).allowed).toBe(true);
    for (let i = 0; i < 3; i++) expect(l.take("google:a", 1020).allowed).toBe(true);
    expect(l.take("google:a", 1020).allowed).toBe(false);
  });

  it("enforces the 120-actions-per-minute ceiling", () => {
    const l = createActionLimiter();
    expect(ACTIONS_PER_MIN).toBe(120);
    for (let sec = 0; sec < 40; sec++) {
      for (let i = 0; i < 3; i++) expect(l.take("a", sec * 1000).allowed).toBe(true);
    }
    expect(l.take("a", 40_000)).toEqual({ allowed: false, retryAfterSec: 20 });
    expect(l.take("b", 40_000).allowed).toBe(true);
    expect(l.take("a", 59_999).allowed).toBe(false);
    for (let i = 0; i < 3; i++) expect(l.take("a", 60_000).allowed).toBe(true);
    expect(l.take("a", 60_000).allowed).toBe(false);
  });

  it("does not gain extra tokens when the clock moves backwards", () => {
    const l = createActionLimiter();
    for (let i = 0; i < 3; i++) expect(l.take("a", 5000).allowed).toBe(true);
    expect(l.take("a", 4000).allowed).toBe(false);
    expect(l.take("a", 5000).allowed).toBe(false);
    expect(l.take("a", 5334).allowed).toBe(true);
    let seed = 7;
    let now = 10_000;
    const fuzz = createActionLimiter();
    const accepted: number[] = [];
    for (let i = 0; i < 2000; i++) {
      seed = (seed * 48271) % 2147483647;
      now += seed % 250;
      if (fuzz.take("f", now).allowed) accepted.push(now);
      expect(accepted.filter((t) => now - t < 60_000).length).toBeLessThanOrEqual(120);
    }
  });

  it("does not consume action tokens for status reads and separates users on the same IP", async () => {
    const env = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", ME_CUSTODY_KEY: "custody-test-key-0123456789abcdef0123456789" };
    const now = Date.now();
    const a = "11111111-2222-4333-8444-555555555555";
    const b = "22222222-2222-4333-8444-555555555555";
    const limiter = createActionLimiter(2, 180);
    const h = createCustodialHandler({
      env: () => env,
      fetchImpl: (async () => Response.json([])) as any,
      now: () => now,
      rateLimiter: createRateLimiter(),
      actionLimiter: limiter,
    });
    const req = async (method: string, sub: string) => {
      let status = 200;
      const res: ApiResponse = { setHeader() {}, status(c) { status = c; return res; }, json() {}, end() {} };
      await h({ method, headers: { cookie: "me_google=" + (await issueGoogleSession(env, sub, now)) }, body: {} }, res);
      return status;
    };
    for (let i = 0; i < 40; i++) expect(await req("GET", a)).not.toBe(429);
    expect(limiter.take("google:" + a, now).allowed).toBe(true);
    expect(limiter.take("google:" + a, now).allowed).toBe(true);
    expect(limiter.take("google:" + a, now).allowed).toBe(false);
    expect(limiter.take("google:" + b, now).allowed).toBe(true);
  });
});

describe("vault and duplicate actions", () => {
  it("locks only the difference needed to reach half", () => {
    const u = 10_000_000n;
    expect(additionalLockAmount(100n * u, 0n)).toBe(50n * u);
    expect(additionalLockAmount(100n * u, 20n * u)).toBe(30n * u);
    expect(additionalLockAmount(100n * u, 50n * u)).toBe(0n);
    expect(additionalLockAmount(100n * u, 80n * u)).toBe(0n);
    expect(additionalLockAmount(1n, 0n)).toBe(0n);
    expect(additionalLockAmount(0n, 0n)).toBe(0n);
    expect(additionalLockAmount(10n, -1n)).toBe(0n);
    expect(additionalLockAmount(10n, 11n)).toBe(0n);
  });

  it("sends only one custodial action during a double tap and releases after completion", async () => {
    vi.stubGlobal("window", { location: { pathname: "/play" } });
    let release!: (r: Response) => void;
    const f = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));
    vi.stubGlobal("fetch", f);
    const first = custodialAction("withdraw_cash", { amount: "1" });
    const second = await custodialAction("withdraw_cash", { amount: "1" });
    expect(second.ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    release(Response.json({ tx_hash: "a".repeat(64) }));
    expect((await first).ok).toBe(true);
    f.mockImplementationOnce(async () => { throw new Error("offline"); });
    expect((await custodialAction("lock_cash", { amount: "1" })).ok).toBe(false);
    f.mockImplementationOnce(async () => Response.json({ tx_hash: "b".repeat(64) }));
    expect((await custodialAction("lock_cash", { amount: "1" })).ok).toBe(true);
  });
});

describe("wallet balance parsing", () => {
  it("parses exact stroops and rejects malformed balances", async () => {
    const { parseUsdcBalance } = await import("../src/engine/vaultActions");
    expect(parseUsdcBalance("0")).toBe(0n);
    expect(parseUsdcBalance("0.0000001")).toBe(1n);
    expect(parseUsdcBalance("25.5000000")).toBe(255_000_000n);
    for (const v of [null, "", "-1", "1e3", "NaN", "1.00000001", " 1", "1.", "<script>"]) expect(parseUsdcBalance(v)).toBeNull();
    let seed = 12345;
    for (let i = 0; i < 500; i++) {
      seed = (seed * 48271) % 2147483647;
      const n = BigInt(seed);
      const value = (n / 10_000_000n).toString() + "." + (n % 10_000_000n).toString().padStart(7, "0");
      expect(parseUsdcBalance(value)).toBe(n);
      const locked = n / 3n;
      const additional = additionalLockAmount(n, locked);
      expect(additional >= 0n && additional <= n - locked).toBe(true);
      expect(locked + additional).toBe(n / 2n);
    }
  });
});

describe("different custodial actions", () => {
  it("queues a different action behind the current one to preserve the account sequence", async () => {
    vi.stubGlobal("window", { location: { pathname: "/play" } });
    const releases: ((r: Response) => void)[] = [];
    const f = vi.fn(() => new Promise<Response>((resolve) => { releases.push(resolve); }));
    vi.stubGlobal("fetch", f);
    const deposit = custodialAction("deposit_cash", { amount: "1" });
    const hire = custodialAction("hire_units", { amount: 1 });
    expect(f).toHaveBeenCalledTimes(1);
    releases[0](Response.json({ error: "failed" }, { status: 422 }));
    expect((await deposit).ok).toBe(false);
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    releases[1](Response.json({ tx_hash: "c".repeat(64) }));
    expect((await hire).ok).toBe(true);
  });
});
