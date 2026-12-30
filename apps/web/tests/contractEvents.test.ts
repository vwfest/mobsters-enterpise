import { describe, expect, it } from "vitest";
import { CONTRACT_START_LEDGER, fetchContractEvents } from "../api/_lib/contractEvents";


const cursor = (ledger: number) => (BigInt(ledger) << 32n).toString().padStart(19, "0") + "-4294967295";
describe("complete contract event history", () => {
  it("follows short and empty pages until the latest ledger", async () => {
    const calls: Record<string, unknown>[] = [];
    const events = await fetchContractEvents(async (method, raw) => {
      const p = raw as Record<string, unknown>;
      if (method === "getHealth") return { oldestLedger: 6406577 };
      calls.push(p);
      if (calls.length === 1) return { events: [], cursor: cursor(CONTRACT_START_LEDGER + 100), latestLedger: CONTRACT_START_LEDGER + 300 };
      if (calls.length === 2) return { events: [{ id: "a" }], cursor: cursor(CONTRACT_START_LEDGER + 200), latestLedger: CONTRACT_START_LEDGER + 300 };
      return { events: [{ id: "b" }], cursor: cursor(CONTRACT_START_LEDGER + 300), latestLedger: CONTRACT_START_LEDGER + 300 };
    }, "C");
    expect(events).toEqual([{ id: "a" }, { id: "b" }]);
    expect(calls).toHaveLength(3);
    expect(calls[0].startLedger).toBe(CONTRACT_START_LEDGER);
    expect((calls[1].pagination as { cursor: string }).cursor).toBe(cursor(CONTRACT_START_LEDGER + 100));
  });

  it("fails closed when a later page fails or the cursor does not advance", async () => {
    let n = 0;
    expect(await fetchContractEvents(async (method) => {
      if (method === "getHealth") return { oldestLedger: CONTRACT_START_LEDGER + 10 };
      n++;
      return n === 1 ? { events: [{ id: "a" }], cursor: cursor(CONTRACT_START_LEDGER + 20), latestLedger: CONTRACT_START_LEDGER + 100 } : null;
    }, "C")).toBeNull();

    expect(await fetchContractEvents(async (method) => {
      if (method === "getHealth") return { oldestLedger: 1 };
      return { events: [], cursor: cursor(CONTRACT_START_LEDGER + 20), latestLedger: CONTRACT_START_LEDGER + 100 };
    }, "C")).toBeNull();
  });
});
