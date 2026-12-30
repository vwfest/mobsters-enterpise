import { describe, expect, it } from "vitest";
import { buildTrustlineTx } from "../api/_lib/starterPack";
import { contractErrorText } from "../api/custodial";
import { validateAction } from "../api/_lib/txGuard";

const REF = "AAAAAgAAAABa44s1ZQ3zcdEJjJwySkC3CvtQjnPIzpQVe1T+ON73bwABhqAAAAAAAAAAAgAAAAEAAAAAAAAAAAAAAAAAAARgAAAAAAAAAAEAAAAAAAAABgAAAAFVU0RDAAAAAM5yXBvWsxCgufTM9SHPi5Cx5JdpALKwevL5kpziody5f/////////8AAAAAAAAAAA==";

describe("trustline envelope regression", () => {
  it("matches the SDK-built changeTrust envelope byte for byte (decodable, not malformed)", () => {
    const x = buildTrustlineTx({ account: "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG", sequence: 1n, nowSec: 1000, networkPassphrase: "Test SDF Network ; September 2015" });
    expect(x).toBe(REF);
  });

  it("is a single CHANGE_TRUST for USDC issued by the Test USDC issuer, source = the account", () => {
    const b = Uint8Array.from(atob(REF), (c) => c.charCodeAt(0));
    const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
    expect(b.length).toBe(148);
    expect(u32(76)).toBe(1); // one operation
    expect(u32(84)).toBe(6); // CHANGE_TRUST
    expect(new TextDecoder().decode(b.subarray(92, 96))).toBe("USDC");
    expect(u32(0)).toBe(2); // TransactionV1 envelope
  });

  it("refuses to build for a non-Testnet passphrase", () => {
    expect(() => buildTrustlineTx({ account: "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG", sequence: 1n, nowSec: 1000, networkPassphrase: "Public Global Stellar Network ; September 2015" })).toThrow();
  });

  it("clients cannot request classic operations or the read-only status call through the custodial API", () => {
    const owner = "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG";
    for (const action of ["changeTrust", "change_trust", "payment", "setOptions", "accountMerge", "get_my_enterprise", "manageSellOffer"]) {
      const r = validateAction(owner, { action, params: {} });
      expect(r.ok, action).toBe(false);
    }
  });
});

describe("contract error text", () => {
  it("maps EnterpriseNotFound to a clear message", () => {
    expect(contractErrorText("HostError: Error(Contract, #8)")).toMatch(/No enterprise on this contract yet/);
  });
  it("maps missing trustline and unknown errors", () => {
    expect(contractErrorText("trustline entry is missing for account")).toMatch(/trustline/);
    expect(contractErrorText("Error(Contract, #99)")).toBe("The game rejected this action (contract error #99).");
    expect(contractErrorText("")).toBe("The game rejected this action.");
  });
});

describe("SAC error #13 is not TargetProtected", () => {
  it("reports a missing trustline when the token reports Contract #13 with the trustline diagnostic", () => {
    const msg = contractErrorText("HostError: Error(Contract, #13)\ntrustline entry is missing for account, GBNOHC...");
    expect(msg).toMatch(/trustline/);
    expect(msg).not.toMatch(/protected/);
  });
  it("still reports the shield for a game TargetProtected error", () => {
    expect(contractErrorText("HostError: Error(Contract, #13)")).toMatch(/protected/);
  });
});
