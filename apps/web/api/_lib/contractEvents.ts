/** The current game contract was initialized in this Testnet ledger. */
export const CONTRACT_START_LEDGER = 6_526_649;

type Rpc = (method: string, params: unknown) => Promise<Record<string, unknown> | null>;

/**
 * Soroban getEvents scans a bounded ledger range per request and may return fewer events
 * than the requested limit, or none, while more ledgers remain. Follow the cursor to the
 * latest ledger. Return null if the scan cannot be completed, never a partial history.
 */
export async function fetchContractEvents(rpc: Rpc, contractId: string): Promise<unknown[] | null> {
  const health = await rpc("getHealth", {});
  if (!health || typeof health.oldestLedger !== "number") return null;
  const filters = [{ type: "contract", contractIds: [contractId] }];
  let params: Record<string, unknown> = {
    startLedger: Math.max(health.oldestLedger, CONTRACT_START_LEDGER),
    filters,
    pagination: { limit: 1000 },
  };
  const all: unknown[] = [];
  let previous: string | null = null;
  for (let page = 0; page < 30; page++) {
    const r = await rpc("getEvents", params);
    if (!r || !Array.isArray(r.events)) return null;
    all.push(...r.events);
    const cursor = typeof r.cursor === "string" ? r.cursor : null;
    if (!cursor) return r.events.length < 1000 ? all : null;
    if (typeof r.latestLedger === "number") {
      const m = /^(\d+)-/.exec(cursor);
      if (!m) return null;
      const ledger = BigInt(m[1]) >> 32n;
      if (ledger >= BigInt(r.latestLedger) && r.events.length < 1000) return all;
    } else if (r.events.length < 1000) {
      return all;
    }
    if (cursor === previous) return null;
    previous = cursor;
    params = { filters, pagination: { limit: 1000, cursor } };
  }
  return null;
}
