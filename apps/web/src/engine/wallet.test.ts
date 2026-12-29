import { describe, expect, it } from "vitest";
import {
  aliasWalletSelf,
  bindAttackIdsToWallet,
  checkPublicAddressInput,
  clearWalletSession,
  crc16Xmodem,
  DISCONNECTED_WALLET,
  isValidStellarPublicKey,
  linkPublicAddress,
  liveSyncPlayerId,
  loadWalletSession,
  looksLikeSecretSeed,
  saveWalletSession,
  SECRET_KEY_WARNING,
  sessionFromFreighter,
  shortenAddress,
  WALLET_STORAGE_KEY,
  walletModeLabel,
  type WalletSession,
} from "./wallet";
import { postPresenceHeartbeat, postAttackRecord, type FetchLike } from "./liveSync";
import { ID_REGEX } from "../../api/_lib/supabase";
import type { AttackHistoryEntry } from "./attackHistory";

// Freshly generated test-only keypairs (not real accounts).
const G1 = "GAT6HPY5RMWHGFD5FLNQR64UPGOGIO5CKW2UMQ6BRBXLGGZN5HTZMEPD";
const S1 = "SBVHVIQB6RROOWIC27ZV7GJIBHXHF5GD6MLO6JLQM5QWPZ4UKTXS7CC4";
const G2 = "GCJMWPTRFVCUMEMEPQWSGD3RW4X4ORVWAXB6LH6EVSCSM5DPOTP3M4CL";
const S2 = "SAUIBJ2Y64EDYGQVVDLBJENY736WQHJQWKWB4GYLUH3YVDPI3JRHT2DA";
const G3 = "GDAUX2WAL4WWHL72B6UGMGIJ3ETUTW5XGPKMVHHEU4QQJ7OLS4A4BRTR";
const PROFILE = "ent_crimson_cartel";

function memStorage(initial?: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    map,
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const connected = (publicKey: string, mode: "freighter" | "public" = "public"): WalletSession => ({
  connected: true,
  mode,
  publicKey,
  network: mode === "freighter" ? "TESTNET" : null,
});

describe("wallet — public address validation", () => {
  it("accepts valid 56-char G… Stellar public keys (checksum verified)", () => {
    for (const g of [G1, G2, G3]) {
      expect(g).toHaveLength(56);
      expect(isValidStellarPublicKey(g)).toBe(true);
      expect(checkPublicAddressInput(g)).toEqual({ ok: true, publicKey: g });
    }
  });

  it("accepts surrounding whitespace and lowercase? no — lowercase is rejected", () => {
    expect(checkPublicAddressInput(`  ${G1}\n`).ok).toBe(true);
    expect(checkPublicAddressInput(G1.toLowerCase()).ok).toBe(false);
  });

  it("rejects a G… address with a corrupted checksum", () => {
    const bad = G1.slice(0, 55) + (G1[55] === "A" ? "B" : "A");
    expect(isValidStellarPublicKey(bad)).toBe(false);
  });

  it("crc16 matches the XMODEM check value for '123456789'", () => {
    expect(crc16Xmodem(new TextEncoder().encode("123456789"))).toBe(0x31c3);
  });
});

describe("wallet — secret seed rejection", () => {
  it("explicitly rejects S… secret seeds with the safety warning", () => {
    for (const s of [S1, S2]) {
      const res = checkPublicAddressInput(s);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.reason).toBe("secret");
        expect(res.error).toBe(SECRET_KEY_WARNING);
        expect(res.error).not.toContain(s);
      }
      expect(looksLikeSecretSeed(s)).toBe(true);
    }
  });

  it("rejects secret seeds that are lowercase, padded, or embedded in other text", () => {
    for (const s of [S1.toLowerCase(), `  ${S1}  `, `secret: ${S1}`, `"${S2}"`, "S" + "A".repeat(55)]) {
      const res = checkPublicAddressInput(s);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("secret");
    }
  });

  it("never persists a rejected secret seed", () => {
    const store = memStorage();
    const { session, check } = linkPublicAddress(S1, store);
    expect(session).toBeNull();
    expect(check.ok).toBe(false);
    expect(store.map.size).toBe(0);
    expect(JSON.stringify([...store.map.values()])).not.toContain(S1);
  });

  it("refuses to save a session whose key is a secret seed", () => {
    const store = memStorage();
    expect(saveWalletSession(connected(S1), store)).toBe(false);
    expect(store.map.has(WALLET_STORAGE_KEY)).toBe(false);
  });

  it("discards a tampered persisted session containing a secret seed", () => {
    const store = memStorage({ [WALLET_STORAGE_KEY]: JSON.stringify({ mode: "public", publicKey: S1 }) });
    expect(loadWalletSession(store)).toEqual(DISCONNECTED_WALLET);
  });
});

describe("wallet — invalid input edge cases", () => {
  const bad: unknown[] = [
    "",
    "   ",
    G1.slice(0, 55),
    G1 + "A",
    "G" + "A".repeat(54),
    G1.slice(0, 10) + "0" + G1.slice(11),
    G1.slice(0, 10) + "1" + G1.slice(11),
    G1.slice(0, 10) + "8" + G1.slice(11),
    G1.slice(0, 10) + "9" + G1.slice(11),
    "<script>alert(1)</script>",
    `<img src=x onerror=alert(1)>${G1}`,
    "javascript:alert(1)",
    "M" + G1.slice(1),
    "C" + G1.slice(1),
    "G".repeat(56),
    "A".repeat(10_000),
    null,
    undefined,
    42,
    { toString: () => G1 },
    [G1],
  ];
  it("rejects invalid lengths, illegal base32 chars, XSS strings, and non-strings", () => {
    for (const b of bad) {
      const res = checkPublicAddressInput(b);
      expect(res.ok, String(b).slice(0, 40)).toBe(false);
    }
  });

  it("fuzz: random mutations of a valid key never crash and never accept a non-key", () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ2345670189<>'\"/;= ";
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < 2000; i++) {
      const chars = G2.split("");
      const n = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) {
        chars[Math.floor(rnd() * 56)] = alphabet[Math.floor(rnd() * alphabet.length)];
      }
      const mutated = chars.join("");
      const res = checkPublicAddressInput(mutated);
      if (res.ok) expect(res.publicKey).toBe(G2);
    }
  });
});

describe("wallet — persistence, Freighter, disconnect", () => {
  it("links a public address and reloads it", () => {
    const store = memStorage();
    const { session } = linkPublicAddress(G1, store);
    expect(session).toEqual(connected(G1));
    expect(loadWalletSession(store)).toEqual(connected(G1));
    expect(walletModeLabel(loadWalletSession(store))).toBe("Public Address");
  });

  it("builds a Freighter session only from a valid public key", () => {
    const s = sessionFromFreighter({ connected: true, publicKey: G2, network: "TESTNET" });
    expect(s).toEqual(connected(G2, "freighter"));
    expect(walletModeLabel(s as WalletSession)).toBe("Freighter · Stellar Testnet");
    expect(sessionFromFreighter({ connected: true, publicKey: S1, network: "TESTNET" })).toBeNull();
    expect(sessionFromFreighter({ connected: false, publicKey: null, network: null })).toBeNull();
    expect(sessionFromFreighter({ connected: true, publicKey: "<b>x</b>", network: null })).toBeNull();
  });

  it("disconnect clears persisted state", () => {
    const store = memStorage();
    linkPublicAddress(G3, store);
    clearWalletSession(store);
    expect(store.map.has(WALLET_STORAGE_KEY)).toBe(false);
    expect(loadWalletSession(store)).toEqual(DISCONNECTED_WALLET);
  });

  it("ignores corrupt persisted JSON", () => {
    for (const raw of ["{", "null", "[]", JSON.stringify({ mode: "admin", publicKey: G1 }), "x".repeat(5000)]) {
      expect(loadWalletSession(memStorage({ [WALLET_STORAGE_KEY]: raw }))).toEqual(DISCONNECTED_WALLET);
    }
  });

  it("shortens addresses for the HUD pill", () => {
    expect(shortenAddress(G1)).toBe(`${G1.slice(0, 4)}…${G1.slice(-4)}`);
  });
});

describe("wallet — Live Sync player_id binding", () => {
  it("G… address satisfies the API id rule ^[A-Za-z0-9_-]{3,80}$", () => {
    for (const g of [G1, G2, G3]) expect(ID_REGEX.test(g)).toBe(true);
    expect(ID_REGEX.test(S1)).toBe(true); // format-only on server; client never sends S…
  });

  it("uses the wallet address when connected, profile id otherwise", () => {
    expect(liveSyncPlayerId(PROFILE, connected(G1))).toBe(G1);
    expect(liveSyncPlayerId(PROFILE, DISCONNECTED_WALLET)).toBe(PROFILE);
    expect(liveSyncPlayerId(PROFILE, null)).toBe(PROFILE);
    expect(liveSyncPlayerId(PROFILE, connected(S1))).toBe(PROFILE);
  });

  it("rewrites only the local profile's ids in outgoing attack records", () => {
    const entry = {
      attackerId: PROFILE,
      defenderId: "ent_harbor_syndicate",
    };
    expect(bindAttackIdsToWallet(entry, PROFILE, connected(G1))).toEqual({
      attackerId: G1,
      defenderId: "ent_harbor_syndicate",
    });
    const incoming = { attackerId: "ent_harbor_syndicate", defenderId: PROFILE };
    expect(bindAttackIdsToWallet(incoming, PROFILE, connected(G1)).defenderId).toBe(G1);
    expect(bindAttackIdsToWallet(entry, PROFILE, DISCONNECTED_WALLET)).toBe(entry);
  });

  it("aliases the remote wallet row back to self", () => {
    const rows = [{ player_id: G1 }, { player_id: "ent_harbor_syndicate" }];
    expect(aliasWalletSelf(rows, PROFILE, connected(G1))).toEqual([
      { player_id: PROFILE },
      { player_id: "ent_harbor_syndicate" },
    ]);
  });

  it("posts the G… address as player_id in presence heartbeats and attack records", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fake: FetchLike = async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ configured: true, mode: "live" }), { status: 200 });
    };
    const session = connected(G1);
    await postPresenceHeartbeat(
      {
        player_id: liveSyncPlayerId(PROFILE, session),
        enterprise_name: "Crimson Cartel",
        rank_tier: 1,
        network_mode: "sandbox",
      },
      fake
    );
    const attack: AttackHistoryEntry = {
      id: "atk-1767000000-1-ent_crimson_cartel-ent_harbor_syndicate",
      timestamp: 1_767_000_000,
      attackerId: PROFILE,
      attackerName: "Crimson Cartel",
      attackerTier: 1,
      defenderId: "ent_harbor_syndicate",
      defenderName: "Harbor Syndicate",
      defenderTier: 1,
      method: "hack",
      outcome: "attacker_won",
      usdcLootedStroops: 100n,
      attackerLosses: { hitmen: 0, thugs: 0, bodyguards: 0 },
      defenderLosses: { hitmen: 1, thugs: 0, bodyguards: 0 },
    };
    await postAttackRecord(bindAttackIdsToWallet(attack, PROFILE, session), "sandbox", 0, null, fake);
    expect(bodies[0].player_id).toBe(G1);
    expect(bodies[1].attacker_id).toBe(G1);
    expect(bodies[1].defender_id).toBe("ent_harbor_syndicate");
    expect(ID_REGEX.test(String(bodies[1].id))).toBe(true);
    expect(JSON.stringify(bodies)).not.toContain(S1);
  });
});
