import { describe, expect, it } from "vitest";
import { buildPackTransfer, inspectPackEnvelope } from "../api/_lib/starterPack";
import { b64ToBytes, TESTNET_PASSPHRASE } from "../api/_lib/txGuard";

describe("starter-pack transfer envelope", () => {
  const distributor = "GCPY5NNTTEMLFXJVAYIN76AGBSURLKB2EXFFR6AHTUNH6TWZXKNWOV4R";
  const recipient = "GCCNLY7ID72KV25BBUCTYUY64I7TGVYXBY5Y64LZABK5HBLDIW5XWCHG";
  const base = { distributor, recipient, sequence: 5n, nowSec: 1000, networkPassphrase: TESTNET_PASSPHRASE };
  const tail = (x: string, count: number) => {
    const b = b64ToBytes(x)!;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return Array.from({ length: count }, (_, i) => v.getUint32(b.length - (count - i) * 4));
  };

  it("ends with auth list, transaction extension and signatures, without an operation extension", () => {
    const x = buildPackTransfer(base);
    expect(tail(x, 8)).toEqual([10, 0, 0, 0, 1_000_000_000, 0, 0, 0]);
    expect(inspectPackEnvelope(x, distributor, TESTNET_PASSPHRASE)).toBe(true);
  });

  it("places prepared Soroban data directly after the authorization list", () => {
    const auth = btoa(String.fromCharCode(1, 2, 3, 4));
    const data = btoa(String.fromCharCode(5, 6, 7, 8));
    const x = buildPackTransfer({ ...base, authB64: [auth], sorobanDataB64: data });
    expect(tail(x, 5)).toEqual([1, 0x01020304, 1, 0x05060708, 0]);
  });
});
