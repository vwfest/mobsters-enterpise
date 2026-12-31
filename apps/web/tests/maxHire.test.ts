import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chainHireView, chainMaxHire, contractTurnsAt, LIVE_MAX_HIRE_UNITS, maxHire,
  parseChainHireState, type ChainHireState,
} from "../src/engine/maxHire";
import { createChainHireStore, type HireSnapshot } from "../src/engine/chainHireStore";
import type { UnitType } from "../src/engine/constants";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";
import { decodeHireMap } from "../api/_lib/hireState";
import { createCustodialHandler } from "../api/custodial";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { issueGoogleSession } from "../api/_lib/googleJwt";
import { encryptSeed, generateTestnetKeypair } from "../api/_lib/custody";
import {
  buildInvokeTransaction, bytesToB64, decodeAccountId, inspectEnvelopeForSigning,
  TESTNET_PASSPHRASE, validateAction,
} from "../api/_lib/txGuard";

const START = 1_800_000_000;
const PRICE = 1_000_000n;
const UNITS: UnitType[] = ["thug", "hitman", "bodyguard"];
const COST: Record<UnitType, number> = { thug: 1, hitman: 2, bodyguard: 2 };

function state(over: Partial<ChainHireState> = {}): ChainHireState {
  return {
    turns: 318, pendingBonusTurns: 0, lastTurnTs: START, ledgerTime: START + 100,
    roundId: 1, roundEnd: START + 72 * 3600,
    cash: "10000000000", lockedCash: "0", hireUsdcCost: PRICE.toString(),
    settled: false, hitmen: 1, thugs: 3, bodyguards: 1,
    wins: 0, losses: 0, protectionUntil: 0, peakPower: 0, attackBoostUntil: 0, defenseBoostUntil: 0,
    roundStart: START, bountyPool: "0", botThiefStash: "0", name: "Crimson Cartel", ...over,
  };
}

// Independent model of src/lib.rs::hire_units and accrue_turns.
function contractAccepts(s: ChainHireState, unit: UnitType, amount: number): boolean {
  if (amount <= 0 || s.settled || s.ledgerTime >= s.roundEnd) return false;
  const end = Math.min(s.ledgerTime, s.roundEnd);
  const cycles = end > s.lastTurnTs ? Math.floor((end - s.lastTurnTs) / 600) : 0;
  const turns = cycles === 0 ? s.turns : Math.min(1500, s.turns + cycles * 25 + s.pendingBonusTurns);
  return turns >= amount * COST[unit] &&
    BigInt(s.cash) - BigInt(s.lockedCash) >= BigInt(amount) * BigInt(s.hireUsdcCost);
}

type X = { kind: "u32" | "u64" | "i128" | "bool" | "string" | "account"; value: any };
function encode(fields: Record<string, X>): string {
  const out: number[] = [];
  const u32 = (n: number) => out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const u64 = (n: bigint) => {
    const v = BigInt.asUintN(64, n);
    u32(Number(v >> 32n)); u32(Number(v & 0xffffffffn));
  };
  const text = (s: string) => {
    u32(s.length);
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    while (out.length % 4) out.push(0);
  };
  u32(17); u32(1); u32(Object.keys(fields).length);
  for (const [k, x] of Object.entries(fields)) {
    u32(15); text(k);
    switch (x.kind) {
      case "u32": u32(3); u32(x.value); break;
      case "u64": u32(5); u64(BigInt(x.value)); break;
      case "i128": {
        u32(10);
        const v = BigInt.asUintN(128, BigInt(x.value));
        u64(v >> 64n); u64(BigInt.asUintN(64, v));
        break;
      }
      case "bool": u32(0); u32(x.value ? 1 : 0); break;
      case "string": u32(14); text(x.value); break;
      case "account":
        u32(18); u32(0); u32(0); out.push(...decodeAccountId(x.value)!); break;
    }
  }
  return bytesToB64(Uint8Array.from(out));
}

describe("maximum hiring", () => {
  it("uses all available turns for each unit", () => {
    const s = state();
    expect(chainMaxHire(s, "thug")).toBe(318);
    expect(chainMaxHire(s, "hitman")).toBe(159);
    expect(chainMaxHire(s, "bodyguard")).toBe(159);
  });

  it("credits regenerated and bonus turns only at the full ledger-time boundary", () => {
    const s = state({ turns: 10, pendingBonusTurns: 100, ledgerTime: START + 599 });
    expect(chainMaxHire(s, "thug")).toBe(10);
    expect(chainMaxHire({ ...s, ledgerTime: START + 600 }, "thug")).toBe(135);
    expect(chainMaxHire({ ...s, ledgerTime: START + 1199 }, "hitman")).toBe(67);
    expect(chainMaxHire({ ...s, ledgerTime: START + 1200 }, "thug")).toBe(160);
    expect(contractTurnsAt(s, START - 1)).toBe(10);
  });

  it("caps regeneration at 1,500 and respects the live per-call limit", () => {
    const s = state({ turns: 1490, pendingBonusTurns: 100, ledgerTime: START + 600 * 100 });
    expect(contractTurnsAt(s, s.ledgerTime)).toBe(1500);
    expect(chainMaxHire(s, "thug")).toBe(LIVE_MAX_HIRE_UNITS);
    expect(chainMaxHire(s, "hitman")).toBe(750);
    expect(maxHire({ turns: 1500, cash: 10_000_000_000n, lockedCash: 0n }, "thug")).toBe(1500);
  });

  it("returns zero for no turns, unavailable chain state, settlement, or an ended round", () => {
    for (const unit of UNITS) {
      expect(chainMaxHire(state({ turns: 0 }), unit)).toBe(0);
      expect(chainMaxHire(null, unit)).toBe(0);
      expect(chainMaxHire(state({ settled: true }), unit)).toBe(0);
      expect(chainMaxHire(state({ ledgerTime: START + 72 * 3600 }), unit)).toBe(0);
    }
    expect(chainMaxHire(state({ turns: 1 }), "hitman")).toBe(0);
  });

  it("limits hiring to unlocked USDC", () => {
    const s = state({ cash: (12n * PRICE + 999_999n).toString(), lockedCash: (9n * PRICE).toString() });
    for (const unit of UNITS) expect(chainMaxHire(s, unit)).toBe(3);
    expect(chainMaxHire(state({ cash: "999999" }), "thug")).toBe(0);
    expect(chainMaxHire(state({ cash: "5000000", lockedCash: "5000000" }), "thug")).toBe(0);
    const rich = maxHire({ turns: 10, cash: 10n ** 30n, lockedCash: 0n }, "thug");
    expect(rich).toBe(10);
    expect(chainMaxHire(state({ thugs: 4_294_967_290 }), "thug")).toBe(5);
  });

  it("discards a stale read from before a hire and publishes the refreshed chain state", async () => {
    const pending: ((s: ChainHireState | null) => void)[] = [];
    let latest: HireSnapshot | null = null;
    const store = createChainHireStore(
      () => new Promise((resolve) => pending.push(resolve)),
      (s) => { latest = s; }
    );
    store.setIdentity("google:player");
    const initial = store.refresh();
    pending.shift()!(state());
    await initial;
    expect(chainMaxHire(latest!.state, "thug")).toBe(318);

    const stale = store.refresh();
    const finishStale = pending.shift()!;
    const action = store.beginAction();
    await store.refresh();
    expect(pending).toHaveLength(0);
    const after = store.refresh(action);
    pending.shift()!(state({ turns: 313, thugs: 8 }));
    await after;
    finishStale(state());
    expect(await stale).toBeNull();
    expect(chainMaxHire(latest!.state, "thug")).toBe(313);

    const oldAccount = store.refresh();
    const finishOldAccount = pending.shift()!;
    const oldAction = store.beginAction();
    store.setIdentity("google:other");
    finishOldAccount(state({ turns: 313 }));
    await oldAccount;
    await store.refresh(oldAction);
    expect(latest).toBeNull();

    const failed = store.refresh();
    pending.shift()!(null);
    await failed;
    expect(chainMaxHire(latest!.state, "thug")).toBe(0);
  });

  it("overlays chain resources without changing the saved browser world", () => {
    const w = createInitialWorld(START);
    const view = getFogOfWarView(w);
    const before = view.myEnterprise.turns;
    const overlay = chainHireView(view, state(), 1000);
    expect(overlay.myEnterprise.turns).toBe(343);
    expect(view.myEnterprise.turns).toBe(before);
    expect(chainHireView(view, null).myEnterprise.turns).toBe(0);
  });

  it("shares in-flight reads and caches only passive refreshes briefly", async () => {
    let resolve!: (s: ChainHireState | null) => void;
    const load = vi.fn(() => new Promise<ChainHireState | null>((r) => { resolve = r; }));
    const store = createChainHireStore(load, () => {});
    store.setIdentity("google:player");
    const a = store.refresh();
    const b = store.refresh();
    const max = store.checkForMax();
    expect(load).toHaveBeenCalledTimes(1);
    resolve(state());
    await Promise.all([a, b, max]);
    expect((await store.refreshRecent())?.turns).toBe(318);
    expect(load).toHaveBeenCalledTimes(1);

    const action = store.beginAction();
    const after = store.refresh(action);
    expect(load).toHaveBeenCalledTimes(2);
    resolve(state({ turns: 313 }));
    expect((await after)?.turns).toBe(313);

    const later = store.checkForMax();
    expect(load).toHaveBeenCalledTimes(3);
    resolve(state({ turns: 300 }));
    expect((await later)?.turns).toBe(300);
  });

  it("shows a confirmed hire immediately without exceeding the remaining resources", async () => {
    let latest: HireSnapshot | null = null;
    const store = createChainHireStore(async () => state({ turns: 10, lastTurnTs: START, ledgerTime: START + 600 }), (s) => { latest = s; });
    store.setIdentity("google:player");
    await store.refresh();
    const action = store.beginAction();
    store.recordHire(action, "hitman", 5);
    expect(chainMaxHire(latest!.state, "thug")).toBe(25);
    expect(latest!.state!.hitmen).toBe(6);
    expect(BigInt(latest!.state!.cash)).toBe(10_000_000_000n - 5n * PRICE);
    const other = store.beginAction();
    store.setIdentity("google:other");
    store.recordHire(other, "thug", 5);
    expect(latest).toBeNull();
  });

  it("disables Max on a timed-out recheck and allows a later fresh read", async () => {
    vi.useFakeTimers();
    let latest: HireSnapshot | null = null;
    let resolveOld!: (s: ChainHireState | null) => void;
    let calls = 0;
    const store = createChainHireStore(() => {
      calls++;
      if (calls === 1) return Promise.resolve(state());
      if (calls === 2) return new Promise((r) => { resolveOld = r; });
      return Promise.resolve(state({ turns: 20 }));
    }, (s) => { latest = s; });
    store.setIdentity("google:player");
    await store.refresh();
    const check = store.checkForMax();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await check).toBeNull();
    expect(chainMaxHire(latest!.state, "thug")).toBe(0);
    resolveOld(state({ turns: 318 }));
    await Promise.resolve();
    expect(chainMaxHire(latest!.state, "thug")).toBe(0);
    expect(await store.checkForMax()).toEqual(state({ turns: 20 }));
  });

  afterEach(() => { vi.useRealTimers(); });

  it("fuzz: computed maximum never exceeds what the contract accepts", () => {
    let seed = 0x5eed1234;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const int = (n: number) => Math.floor(rnd() * n);
    for (let i = 0; i < 5000; i++) {
      const locked = BigInt(int(100)) * PRICE;
      const s = state({
        turns: int(1501),
        pendingBonusTurns: int(5) * 100,
        ledgerTime: START + int(300000) - 1000,
        cash: (locked + BigInt(int(2000)) * PRICE + BigInt(int(1_000_000))).toString(),
        lockedCash: locked.toString(),
        settled: i % 53 === 0,
      });
      for (const unit of UNITS) {
        const n = chainMaxHire(s, unit);
        expect(Number.isInteger(n) && n >= 0 && n <= LIVE_MAX_HIRE_UNITS).toBe(true);
        // Every smaller positive quantity is also valid; verify the upper boundary for all nonzero results.
        if (n > 0) expect(contractAccepts(s, unit, n)).toBe(true);
        const onePerTurnLimit = n === 0 || !contractAccepts(s, unit, n + 1) || n === LIVE_MAX_HIRE_UNITS;
        expect(onePerTurnLimit).toBe(true);
      }
    }
  });
});

describe("read-only chain hiring API", () => {
  const SUB = "11111111-2222-4333-8444-555555555555";
  const ENV = { SUPABASE_URL: "https://hihzwgdplltwpzdnzvaa.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-role-placeholder-for-tests-000", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef", ME_CUSTODY_KEY: "custody-test-key-0123456789abcdef0123456789" };

  async function setup(options: { mismatch?: boolean; fail?: boolean; wrongOwner?: boolean } = {}) {
    const kp = await generateTestnetKeypair();
    const other = await generateTestnetKeypair();
    const enc = (await encryptSeed(ENV, SUB, kp.seed))!;
    const account = { google_user_id: SUB, public_key: kp.publicKey, ...enc, funded_at: new Date().toISOString() };
    const s = state({ turns: 313, thugs: 8 });
    const enterprise = encode({
      owner: { kind: "account", value: options.wrongOwner ? other.publicKey : kp.publicKey },
      name: { kind: "string", value: "Player" },
      round_id: { kind: "u32", value: 1 },
      cash: { kind: "i128", value: s.cash },
      locked_cash: { kind: "i128", value: s.lockedCash },
      turns: { kind: "u32", value: s.turns },
      pending_bonus_turns: { kind: "u32", value: 0 },
      last_turn_ts: { kind: "u64", value: START },
      hitmen: { kind: "u32", value: 1 },
      thugs: { kind: "u32", value: 8 },
      bodyguards: { kind: "u32", value: 1 },
      settled: { kind: "bool", value: false },
      wins: { kind: "u32", value: 0 },
      losses: { kind: "u32", value: 0 },
      protection_until: { kind: "u64", value: START + 3600 },
      peak_power: { kind: "u32", value: 104 },
      attack_boost_until: { kind: "u64", value: 0 },
      defense_boost_until: { kind: "u64", value: 0 },
    });
    const config = encode({
      round_id: { kind: "u32", value: 1 },
      round_end: { kind: "u64", value: s.roundEnd },
      hire_usdc_cost: { kind: "i128", value: s.hireUsdcCost },
      round_start: { kind: "u64", value: START },
      bounty_pool: { kind: "i128", value: "576630000" },
    });
    const calls: string[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.hostname === "horizon-testnet.stellar.org") {
        if (u.pathname.startsWith("/ledgers/")) {
          calls.push("horizon-ledger");
          return Response.json({ sequence: 100, closed_at: new Date(s.ledgerTime * 1000).toISOString() });
        }
        return Response.json({ sequence: "100" });
      }
      if (u.hostname === "soroban-testnet.stellar.org") {
        const b = JSON.parse(String(init?.body));
        calls.push(b.method);
        if (b.method === "getLatestLedger") {
          return Response.json({ result: { sequence: options.mismatch ? 101 : 100, closeTime: String(s.ledgerTime + (options.mismatch ? 1000 : 0)) } });
        }
        if (b.method === "simulateTransaction") {
          if (options.fail) return Response.json({ result: { error: "unavailable" } });
          const tx = atob(b.params.transaction);
          calls.push(tx.includes("get_config") ? "get_config" : tx.includes("get_my_enterprise") ? "get_my_enterprise" : "unexpected");
          return Response.json({ result: { latestLedger: 100, results: [{ xdr: tx.includes("get_config") ? config : enterprise }] } });
        }
        throw new Error("unexpected chain write");
      }
      return Response.json([account]);
    };
    const now = Date.now();
    const handler = createCustodialHandler({ env: () => ENV, fetchImpl: fetchImpl as typeof fetch, now: () => now, rateLimiter: createRateLimiter(100000) });
    const cookie = "me_google=" + await issueGoogleSession(ENV, SUB, now);
    const get = async (signedIn = true) => {
      let status = 0; let body: any;
      const res: ApiResponse = { setHeader() {}, status(c) { status = c; return res; }, json(p) { body = p; }, end() {} };
      await handler({ method: "GET", url: "/api/custodial?hire=1", headers: signedIn ? { cookie } : {} }, res);
      return { status, body };
    };
    return { kp, get, calls, enterprise, publicKey: kp.publicKey };
  }

  it("returns only the signed-in player's resources and never submits a transaction", async () => {
    const t = await setup();
    expect((await t.get(false)).status).toBe(401);
    const r = await t.get();
    expect(r.status).toBe(200);
    const parsed = parseChainHireState(r.body.hire_state);
    expect(chainMaxHire(parsed, "thug")).toBe(313);
    expect(JSON.stringify(r.body)).not.toContain(t.publicKey);
    expect(t.calls).not.toContain("sendTransaction");
    expect(t.calls).toContain("get_config");
    expect(decodeHireMap(t.enterprise.slice(0, -8))).toBeNull();
  });

  it("uses the simulation ledger's timestamp when ledgers advance between reads", async () => {
    const t = await setup({ mismatch: true });
    const r = await t.get();
    expect(r.body.hire_state.ledgerTime).toBe(START + 100);
    expect(t.calls).toContain("horizon-ledger");
  });

  it("fails closed on chain errors or a mismatched owner", async () => {
    expect((await (await setup({ fail: true })).get()).status).toBe(502);
    expect((await (await setup({ wrongOwner: true })).get()).status).toBe(502);
  });

  it("does not allow clients or signing to use the simulation-only config call", async () => {
    const kp = await generateTestnetKeypair();
    expect(validateAction(kp.publicKey, { action: "get_config", params: {} }).ok).toBe(false);
    const tx = buildInvokeTransaction({
      sourcePublicKey: kp.publicKey, sequence: 1n, action: { fn: "get_config", args: [] },
      networkPassphrase: TESTNET_PASSPHRASE, nowSec: START, maxTimeSec: START + 60,
    });
    expect(inspectEnvelopeForSigning(tx, kp.publicKey, TESTNET_PASSPHRASE)).toBeNull();
  });
});
