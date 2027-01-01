import { describe, expect, it } from "vitest";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { attacksFromEvents, parseAttackEvent } from "../api/_lib/attackFeed";
import { attackOutcomeFromTx } from "../api/_lib/attackOutcome";
import { decodeContractEvent } from "../api/_lib/eventXdr";
import { parseAttackOutcome } from "../src/engine/custodialClient";
import { parseLiveFeed } from "../src/engine/liveFeed";
import { collectLiveRaidAlerts, liveHistoryForPlayer } from "../src/engine/raidAlerts";

// Real Testnet data from Jan 1, 2027: MOBENT raided Stonedstallone (12:20 AM PT, defender held),
// then Stonedstallone used revenge on MOBENT (12:25 AM PT, attacker won, 10.47 test USDC stolen).
const fx = JSON.parse(readFileSync(new URL("./fixtures/live-attack-events.json", import.meta.url), "utf8")) as {
  transactions: Record<string, { status: string; events: { contractEventsXdr: string[][] } }>;
  rpcEvents: { id: string; ledgerClosedAt: string; topic: string[]; value: string; txHash: string }[];
};
const MOBENT = "GAJ7YF7FTIH7IE546PUI2BLU654AL7CQWLEHLSODC6J3MUJJOUW3RPJT";
const STONED = "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG";
const TX_MOBENT = "f99c3de1342e1e0351d56469b933ebb7a5671eb5cbd79810cf791af67dd1e219";
const TX_STONED = "1009c482b76fa24945713df3c26c42f40e595c1611db59515f213575167b8a7e";
const names = new Map([[MOBENT, "MOBENT"], [STONED, "Stonedstallone"]]);

function u32(n: number): number[] { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
function sym(v: string): number[] { const b = [...v].map((c) => c.charCodeAt(0)); return [...u32(15), ...u32(b.length), ...b, ...Array((4 - (b.length % 4)) % 4).fill(0)]; }
function acct(fill: number): number[] { return [...u32(18), ...u32(0), ...u32(0), ...Array(32).fill(fill)]; }
function b64(bytes: number[]): string { return btoa(String.fromCharCode(...bytes)); }
function methodEvent(methodBytes: number[]) {
  const value = [
    ...u32(17), ...u32(1), ...u32(3),
    ...sym("attacker_won"), ...u32(0), ...u32(1),
    ...sym("cash_stolen"), ...u32(10), ...u32(0), ...u32(0), ...u32(0), ...u32(5),
    ...sym("method"), ...methodBytes,
  ];
  return {
    id: "evt-method",
    ledgerClosedAt: "2027-01-01T08:20:48Z",
    topic: [b64(sym("attack_resolved_event")), b64(u32(3).concat(u32(1))), b64(acct(1)), b64(acct(2))],
    value: b64(value),
  };
}

describe("live feed reads real v2 attack events (numeric AttackMethod enum)", () => {
  it("parses every real attack_resolved_event from the contract", () => {
    const head = b64(sym("attack_resolved_event"));
    const resolved = fx.rpcEvents.filter((e) => e.topic[0] === head);
    expect(resolved.length).toBeGreaterThanOrEqual(5);
    expect(attacksFromEvents(fx.rpcEvents, names).length).toBe(resolved.length);
  });

  it("shows MOBENT's raid in Stonedstallone's bell and Past Attacks", () => {
    const rows = attacksFromEvents(fx.rpcEvents, names, STONED);
    const feed = parseLiveFeed(JSON.parse(JSON.stringify(rows)));
    const alerts = collectLiveRaidAlerts(feed);
    expect(alerts.some((a) => a.attackerName === "MOBENT" && a.method === "Drive-by" && a.won)).toBe(true);
    const history = liveHistoryForPlayer(feed);
    expect(history.some((e) => e.attackerName === "MOBENT" && e.defenderName === "Stonedstallone" && e.incoming)).toBe(true);
    expect(history.some((e) => e.attackerName === "Stonedstallone" && e.defenderName === "MOBENT" && e.outgoing && e.outcome === "attacker_won")).toBe(true);
  });

  it("shows the raid as outgoing for the attacker MOBENT, with no self alert", () => {
    const rows = attacksFromEvents(fx.rpcEvents, names, MOBENT);
    const feed = parseLiveFeed(JSON.parse(JSON.stringify(rows)));
    expect(liveHistoryForPlayer(feed).some((e) => e.outgoing && e.defenderName === "Stonedstallone")).toBe(true);
    expect(collectLiveRaidAlerts(feed).some((a) => a.attackerName === "MOBENT")).toBe(false);
  });

  it("maps each enum code and rejects unknown codes", () => {
    expect(parseAttackEvent(methodEvent([...u32(3), ...u32(0)]), names)?.method).toBe("hack");
    expect(parseAttackEvent(methodEvent([...u32(3), ...u32(1)]), names)?.method).toBe("invade");
    expect(parseAttackEvent(methodEvent([...u32(3), ...u32(2)]), names)?.method).toBe("driveby");
    for (const bad of [3, 4, 255, 2 ** 32 - 1]) expect(parseAttackEvent(methodEvent([...u32(3), ...u32(bad)]), names)).toBeNull();
    // Legacy symbol encoding still works.
    expect(parseAttackEvent(methodEvent(sym("drive_by")), names)?.method).toBe("driveby");
  });

  it("fuzz: random method encodings never throw", () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    for (let i = 0; i < 500; i++) {
      const kind = Math.floor(rnd() * 4);
      const bytes = kind === 0 ? [...u32(3), ...u32(Math.floor(rnd() * 2 ** 32))] : kind === 1 ? sym("m" + i) : kind === 2 ? [...u32(Math.floor(rnd() * 20))] : [];
      expect(() => parseAttackEvent(methodEvent(bytes), names)).not.toThrow();
    }
  });
});

describe("raid outcome from the confirmed transaction", () => {
  it("decodes contract events and reads MOBENT's repelled raid", () => {
    const tx = fx.transactions[TX_MOBENT];
    const decoded = tx.events.contractEventsXdr[0].map((e) => decodeContractEvent(e));
    expect(decoded.every((d) => d && d.contractId === "CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH")).toBe(true);
    const out = attackOutcomeFromTx(tx, MOBENT);
    expect(out).toMatchObject({ attacker_won: false, cash_stolen: "0", method: "driveby", revenge_used: false });
    expect(out?.attacker_losses.thugs).toBe(2);
  });

  it("reads Stonedstallone's winning revenge", () => {
    const out = attackOutcomeFromTx(fx.transactions[TX_STONED], STONED);
    expect(out).toMatchObject({ attacker_won: true, cash_stolen: "104700000", revenge_used: true });
  });

  it("refuses to attribute someone else's raid, failed txs, or malformed data", () => {
    expect(attackOutcomeFromTx(fx.transactions[TX_MOBENT], STONED)).toBeNull();
    expect(attackOutcomeFromTx({ ...fx.transactions[TX_MOBENT], status: "FAILED" }, MOBENT)).toBeNull();
    for (const junk of [null, undefined, 0, "x", {}, [], { status: "SUCCESS" }, { status: "SUCCESS", events: { contractEventsXdr: "x" } }, { status: "SUCCESS", events: { contractEventsXdr: [[null, 1, "AAAA", "////"]] } }]) {
      expect(() => attackOutcomeFromTx(junk, MOBENT)).not.toThrow();
      expect(attackOutcomeFromTx(junk, MOBENT)).toBeNull();
    }
    expect(attackOutcomeFromTx(fx.transactions[TX_MOBENT], "not-an-address")).toBeNull();
    for (const bad of ["", "AAAA", "!!!!", fx.transactions[TX_MOBENT].events.contractEventsXdr[0][2].slice(0, 60)]) {
      expect(decodeContractEvent(bad)).toBeNull();
    }
  });

  it("client accepts only well-formed outcomes", () => {
    const server = attackOutcomeFromTx(fx.transactions[TX_STONED], STONED);
    expect(parseAttackOutcome(JSON.parse(JSON.stringify(server)))).toMatchObject({ attackerWon: true, cashStolen: 104700000n, revengeUsed: true });
    for (const bad of [null, [], "x", {}, { attacker_won: "yes", cash_stolen: "1", jackpot_payout: "0" }, { attacker_won: true, cash_stolen: "-1", jackpot_payout: "0" }, { attacker_won: true, cash_stolen: "1e5", jackpot_payout: "0" }]) {
      expect(parseAttackOutcome(bad)).toBeUndefined();
    }
  });
});
