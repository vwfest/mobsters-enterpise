import { describe, expect, it, vi } from "vitest";
import { attachLiveIntel, decodeScoutResult, mapLiveIntel, readPublicRivals, RivalIntelUnavailable } from "../api/_lib/hireState";
import { rivalKey } from "../api/_lib/rivalTargets";
import { generateTestnetKeypair } from "../api/_lib/custody";
import { bytesToB64, decodeAccountId, validateAction } from "../api/_lib/txGuard";
import { contractErrorText } from "../api/_lib/contractErrors";
import { createActionLimiter } from "../api/_lib/custodialLimits";
import { applyLiveRivals, parseLiveRivals } from "../src/engine/liveRivals";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";
import { custodialAction } from "../src/engine/custodialClient";

const u = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const str = (s: string, t = 14) => { const b = [...new TextEncoder().encode(s)]; return [...u(t), ...u(b.length), ...b, ...Array((4 - b.length % 4) % 4).fill(0)]; };
const n32 = (n: number) => [...u(3), ...u(n)];
const n64 = (n: number) => [...u(5), ...u(0), ...u(n)];
const cash = (n: number) => [...u(10), ...u(0), ...u(0), ...u(0), ...u(n)];
const addr = (a: string) => [...u(18), ...u(0), ...u(0), ...decodeAccountId(a)!];
const map = (f: Record<string, number[]>) => [...u(17), ...u(1), ...u(Object.keys(f).length), ...Object.entries(f).flatMap(([k,v]) => [...str(k,15), ...v])];
const b64 = (a: number[]) => bytesToB64(new Uint8Array(a));
const VOID = b64(u(1));
const NOW = 1_800_000_000;
const END = NOW + 3 * 86400;

async function setup() {
  const [a, b, c] = await Promise.all([generateTestnetKeypair(), generateTestnetKeypair(), generateTestnetKeypair()]);
  const key = (await rivalKey({ ME_SESSION_SECRET: "intel-test-secret-0123456789abcdef" }))!;
  const entity = (owner: string, name: string) => map({
    owner: addr(owner), name: str(name), round_id: n32(round), protection_until: n64(NOW + 100),
    settled: [...u(0), ...u(0)], wins: n32(0), losses: n32(0), rank_tier: n32(1),
  });
  const intel = (owner = c.publicKey) => b64(map({
    target: addr(owner), defense_power: n64(42), cash: cash(770_000_000), revealed_at_ts: n64(NOW - 10), source: n32(0),
  }));
  const stored = new Map<string, string>([[a.publicKey + ":" + c.publicKey, intel()]]);
  const people = [a,b,c];
  const intelCalls: string[] = [];
  const raw = (s: string) => String.fromCharCode(...decodeAccountId(s)!);
  let round = 1;
  const rpc = async (_f: typeof fetch, method: string, p: unknown) => {
    expect(method).toBe("simulateTransaction");
    const tx = atob((p as {transaction:string}).transaction);
    const result = (xdr: string) => ({ results: [{xdr}] });
    if (tx.includes("list_enterprises")) {
      return result(b64([...u(16), ...u(1), ...u(3), ...people.flatMap((p,i) => entity(p.publicKey, "Syndicate " + i))]));
    }
    if (tx.includes("get_config")) return result(b64(map({round_id:n32(round), round_end:n64(END)})));
    if (tx.includes("get_intel")) {
      const args = tx.slice(tx.indexOf("get_intel"));
      const found = people.map(p => ({id:p.publicKey, at:args.indexOf(raw(p.publicKey))})).filter(p => p.at >= 0).sort((x,y)=>x.at-y.at);
      const pair = found[0].id + ":" + found[1].id;
      intelCalls.push(pair);
      return result(stored.get(pair) ?? VOID);
    }
    throw new Error("unexpected call");
  };
  const read = async (viewer: string, only?: string, time = NOW) => {
    const listed = (await readPublicRivals(fetch, rpc, viewer, 1n, time * 1000, key))!;
    return attachLiveIntel(fetch, rpc, viewer, 1n, time * 1000, listed, key, only);
  };
  return {a,b,c,stored,intel,intelCalls,read,nextRound:()=>{round=2;stored.clear();}};
}

describe("live scout intel", () => {
  it("maps confirmed scout results and stored intel onto the rival row without addresses", async () => {
    const t = await setup();
    const rows = await t.read(t.a.publicKey);
    expect(JSON.stringify(rows)).not.toMatch(/G[A-Z2-7]{55}/);
    const view = getFogOfWarView(createInitialWorld(NOW));
    const mapped = applyLiveRivals({...view, now:NOW, roundEnd:END}, parseLiveRivals(rows));
    const row = mapped.directory.find(r => r.publicInfo.name === "Syndicate 2")!;
    expect(row.intel).toEqual({targetId:row.publicInfo.id, defensePower:42, cash:770_000_000n, revealedAt:NOW-10, source:"scout"});
    expect(decodeScoutResult(b64(map({success:[...u(0),...u(1)], revealed_defense_power:n64(42), revealed_cash:cash(770_000_000)}))))
      .toEqual({success:true, defensePower:42, cash:"770000000"});
    expect(decodeScoutResult(b64(map({success:[...u(0),...u(0)], revealed_defense_power:u(1), revealed_cash:u(1)})))).toEqual({success:false});
  });

  it("returns intel only to the player who revealed it and rejects forged ids", async () => {
    const t = await setup();
    const own = await t.read(t.a.publicKey);
    const id = own.find(r => r.intel)!.id;
    expect((await t.read(t.a.publicKey,id))[0].intel?.defensePower).toBe(42);
    expect((await t.read(t.b.publicKey,id))[0].intel).toBeNull();
    expect((await t.read(t.b.publicKey)).every(r => r.intel === null)).toBe(true);
    for (const forged of ["chain-1", "r_"+"A".repeat(22), t.c.publicKey]) {
      await expect(t.read(t.b.publicKey, forged)).rejects.toBeInstanceOf(RivalIntelUnavailable);
    }
    expect(mapLiveIntel(t.intel(t.b.publicKey),t.c.publicKey,NOW,END)).toBeNull();
    expect(validateAction(t.a.publicKey,{action:"get_intel",params:{}}).ok).toBe(false);
  });

  it("shows no intel for empty, malformed, or expired snapshots", async () => {
    const t = await setup();
    expect(mapLiveIntel(VOID,t.c.publicKey,NOW,END)).toBeNull();
    expect(mapLiveIntel("%%%",t.c.publicKey,NOW,END)).toBeNull();
    expect(mapLiveIntel(t.intel(),t.c.publicKey,END,END)).toBeNull();
    const rows = await t.read(t.a.publicKey);
    const view = getFogOfWarView(createInitialWorld(NOW));
    expect(applyLiveRivals({...view,now:END,roundEnd:END},parseLiveRivals(rows)).directory.every(r=>r.intel===null)).toBe(true);
    const before = t.intelCalls.length;
    expect((await t.read(t.a.publicKey,undefined,END)).every(r=>r.intel===null)).toBe(true);
    expect(t.intelCalls.length).toBe(before);
    t.nextRound();
    expect((await t.read(t.a.publicKey)).every(r=>r.intel===null)).toBe(true);
  });

  it("reports insufficient cash and rate limiting for scouting", async () => {
    expect(contractErrorText("HostError: Error(Contract, #10)",undefined,"scout_enterprise")).toContain("Not enough unlocked cash");
    const limiter = createActionLimiter();
    const results = Array.from({length:4},()=>limiter.take("google:test",NOW*1000).allowed);
    expect(results).toEqual([true,true,true,false]);
    const spy = vi.spyOn(globalThis,"fetch").mockResolvedValue(Response.json({}, {status:429}));
    try {
      expect(await custodialAction("scout_enterprise",{target_id:"r_"+"A".repeat(22),fee_usdc:"5000000"}))
        .toEqual({ok:false,error:"Too many actions. Please wait a few seconds and try again."});
    } finally { spy.mockRestore(); }
  });
});
