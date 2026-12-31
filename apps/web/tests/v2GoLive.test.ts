import { describe, expect, it } from "vitest";
import {
  buildInvokeTransaction,
  GAME_CONTRACT,
  inspectEnvelopeForSigning,
  LEGACY_V1_CONTRACT,
  TESTNET_PASSPHRASE,
  decodeAccountId,
} from "../api/_lib/txGuard";
import { fetchLiveLeaderboardSource } from "../api/leaderboard";
import { CONTRACT_NS, migratePlaySaves, SAVE_VERSION, SAVE_VERSION_KEY } from "../src/engine/saveVersion";
import { STORAGE_KEY, NEXT_MOVE_DISMISSED_KEY } from "../src/engine/storage";
import { PRESENCE_KEY, PRESENCE_CHANNEL } from "../src/engine/presence";
import { CAP_STORAGE_KEY, CAP_CHANNEL } from "../src/engine/depositCapClient";
import { alertStorageKey } from "../src/engine/raidAlerts";
import { rivalKey } from "../api/_lib/rivalTargets";

const SRC = "GCPY5NNTTEMLFXJVAYIN76AGBSURLKB2EXFFR6AHTUNH6TWZXKNWOV4R";

describe("v2 go-live: contract-ID namespacing", () => {
  it("namespaces all /play browser storage keys by contract ID while preserving prefix", () => {
    for (const k of [STORAGE_KEY, NEXT_MOVE_DISMISSED_KEY, PRESENCE_KEY, PRESENCE_CHANNEL, CAP_STORAGE_KEY, CAP_CHANNEL]) {
      expect(k.startsWith("mobsters_enterpise_")).toBe(true);
      expect(k.endsWith("_" + CONTRACT_NS)).toBe(true);
    }
    expect(alertStorageKey("play", "p1")).toContain("play_" + CONTRACT_NS);
    expect(alertStorageKey("judges", "p1")).not.toContain(CONTRACT_NS);
  });

  it("wipes both legacy un-namespaced and stale contract-namespaced keys on contract change", () => {
    const store = new Map<string, string>([
      ["mobsters_enterpise_world_v1", "old-unscoped"],
      ["mobsters_enterpise_world_v1_deadbeef", "old-contract"],
      ["mobsters_enterpise_terms_v1", "accepted"],
      ["mobsters_enterpise_judges_world_v1", "keep-judges"],
      [SAVE_VERSION_KEY, "contract:COLD"],
    ]);
    const mockStorage = {
      get length() { return store.size; },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => store.clear(),
    } as Storage;

    expect(migratePlaySaves(mockStorage, "/play")).toBe("reset");
    expect(store.get("mobsters_enterpise_world_v1")).toBeUndefined();
    expect(store.get("mobsters_enterpise_world_v1_deadbeef")).toBeUndefined();
    expect(store.get("mobsters_enterpise_terms_v1")).toBe("accepted");
    expect(store.get("mobsters_enterpise_judges_world_v1")).toBe("keep-judges");
    expect(store.get(SAVE_VERSION_KEY)).toBe(SAVE_VERSION);
  });

  it("derives rival HMAC key scoped to GAME_CONTRACT", async () => {
    const key = await rivalKey({ ME_SESSION_SECRET: "test-secret-0123456789abcdef0123456789" });
    expect(key).not.toBeNull();
    expect(key!.length).toBe(32);
  });
});

describe("v2 go-live: legacy v1 withdraw guard", () => {
  it("allows withdraw_cash and get_my_enterprise on LEGACY_V1_CONTRACT", () => {
    const me = decodeAccountId(SRC)!;
    const wdEnv = buildInvokeTransaction({
      sourcePublicKey: SRC,
      sequence: 1n,
      action: { fn: "withdraw_cash", args: [{ k: "account", raw: me }, { k: "i128", v: 10_0000000n }] },
      contractId: LEGACY_V1_CONTRACT,
      networkPassphrase: TESTNET_PASSPHRASE,
      nowSec: 1700000000,
    });
    const summary = inspectEnvelopeForSigning(wdEnv, SRC, TESTNET_PASSPHRASE, LEGACY_V1_CONTRACT);
    expect(summary).toEqual({ source: SRC, contract: LEGACY_V1_CONTRACT, fn: "withdraw_cash" });

    const readEnv = buildInvokeTransaction({
      sourcePublicKey: SRC,
      sequence: 1n,
      action: { fn: "get_my_enterprise", args: [{ k: "account", raw: me }] },
      contractId: LEGACY_V1_CONTRACT,
      networkPassphrase: TESTNET_PASSPHRASE,
      nowSec: 1700000000,
    });
    expect(typeof readEnv).toBe("string");
  });

  it("blocks arbitrary non-allowlisted contracts", () => {
    const me = decodeAccountId(SRC)!;
    expect(() =>
      buildInvokeTransaction({
        sourcePublicKey: SRC,
        sequence: 1n,
        action: { fn: "withdraw_cash", args: [{ k: "account", raw: me }, { k: "i128", v: 10_0000000n }] },
        contractId: "CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE",
        networkPassphrase: TESTNET_PASSPHRASE,
        nowSec: 1700000000,
      })
    ).toThrow("contract not allowed");
  });
});

describe("v2 go-live: live leaderboard RPC source", () => {
  it("builds a valid get_tier_leaderboard read-only simulation envelope", () => {
    const env = buildInvokeTransaction({
      sourcePublicKey: SRC,
      sequence: 0n,
      action: { fn: "get_tier_leaderboard", args: [] },
      networkPassphrase: TESTNET_PASSPHRASE,
      nowSec: 1700000000,
    });
    expect(typeof env).toBe("string");
    expect(env.length).toBeGreaterThan(40);
  });

  it("degrades gracefully when get_tier_leaderboard is missing on v1 contract", async () => {
    // Minimal ScVal Map { "bounty_pool": i128(100000000), "round_id": u32(1) }
    // Encode manually: map(17), present(1), len(2),
    //   sym("bounty_pool"), i128(0, 100000000),
    //   sym("round_id"), u32(1)
    const parts: number[] = [];
    const u32 = (v: number) => parts.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    const sym = (s: string) => {
      u32(15);
      u32(s.length);
      for (let i = 0; i < s.length; i++) parts.push(s.charCodeAt(i));
      for (let i = s.length % 4; i !== 0 && i < 4; i++) parts.push(0);
    };
    u32(17); u32(1); u32(2);
    sym("bounty_pool"); u32(10); u32(0); u32(0); u32(0); u32(100_0000000);
    sym("round_id"); u32(3); u32(1);
    const cfgB64 = btoa(String.fromCharCode(...parts));

    let call = 0;
    const mockFetch = (async () => {
      call++;
      if (call === 1) {
        return new Response(JSON.stringify({ result: { results: [{ xdr: cfgB64 }] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: { error: "HostError: MissingValue" } }), { status: 200 });
    }) as unknown as typeof fetch;

    const res = await fetchLiveLeaderboardSource(mockFetch, "https://rpc.example", 1700000000000);
    expect(res.v2Active).toBe(false);
    expect(res.roundId).toBe(1);
    expect(res.jackpotPoolStroops).toBe(100_0000000n);
    expect(GAME_CONTRACT).toBeTruthy();
  });
});
