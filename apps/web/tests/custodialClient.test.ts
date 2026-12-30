import { describe, expect, it } from "vitest";
import { CUSTODIAL_LABEL, CUSTODIAL_NETWORK, custodialAction } from "../src/engine/custodialClient";

describe("custodial client", () => {
  it("is hard-wired to Testnet and carries the beta label", () => {
    expect(CUSTODIAL_NETWORK).toBe("TESTNET");
    expect(CUSTODIAL_LABEL).toBe("Beta · Testnet account held by the game · no real value");
  });
  it("sends action, params, testnet marker and a fresh idempotency key; never XDR", async () => {
    const seen: any[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (_u: string, init: RequestInit) => {
      seen.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ tx_hash: "cd".repeat(32), status: "success" }), { status: 200 });
    }) as any;
    try {
      const a = await custodialAction("deposit_cash", { amount: "5" });
      const b = await custodialAction("deposit_cash", { amount: "5" });
      expect(a.ok && b.ok).toBe(true);
      expect(seen[0].network).toBe("TESTNET");
      expect(seen[0].idempotency_key).toMatch(/^c[0-9a-f]{32}$/);
      expect(seen[0].idempotency_key).not.toBe(seen[1].idempotency_key);
      expect(Object.keys(seen[0]).sort()).toEqual(["action", "idempotency_key", "network", "params"]);
    } finally {
      globalThis.fetch = orig;
    }
  });
  it("surfaces server errors", async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: "Round limit reached ($1,000)." }), { status: 409 })) as any;
    try {
      const r = await custodialAction("deposit_cash", { amount: "5" });
      expect(r.ok).toBe(false);
      expect(r.error).toContain("Round limit");
    } finally {
      globalThis.fetch = orig;
    }
  });
});
