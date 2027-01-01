import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
import { publicAttackCooldowns } from "../api/_lib/attackCooldowns";
import { decodeScVal, encodeStellarAccount } from "../api/_lib/eventXdr";
import { rivalId } from "../api/_lib/rivalTargets";
import { ATTACK_PAIR_COOLDOWN_SECS } from "../src/engine/constants";
import { V2_ATTACK_PAIR_COOLDOWN_SECS } from "../src/engine/v2Rules";
import {
  ATTACK_COOLDOWN_FALLBACK,
  attackCooldownStatus,
  cooldownErrorMessage,
  fetchCooldownData,
  formatAttackCooldown,
  formatPastAttackTime,
  formatRaidCountdown,
  isAttackCooldownError,
  parseCooldownData,
} from "../src/engine/attackCooldown";
import { alertTimeAgo } from "../src/engine/raidAlerts";
import { buildPresenceView, formatRelativeActivity } from "../src/engine/presence";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";
import { applyLiveRivals, type LiveRival } from "../src/engine/liveRivals";
import { TargetsPanel } from "../src/components/TargetsPanel";
import { LiveActivityPanel } from "../src/components/LiveActivityPanel";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const LAST = Date.parse("2027-01-01T09:25:00Z") / 1000; // 1:25 AM PT; ready at 2:25 AM PT
const A = "r_" + "A".repeat(22);
const B = "r_" + "B".repeat(22);
const KEY = new Uint8Array(32).fill(7);

function u32(n: number): number[] { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
function b64(bytes: number[]): string { return btoa(String.fromCharCode(...bytes)); }
function sym(v: string): string {
  const b = [...v].map((c) => c.charCodeAt(0));
  return b64([...u32(15), ...u32(b.length), ...b, ...Array((4 - (b.length % 4)) % 4).fill(0)]);
}
function acct(fill: number): string { return b64([...u32(18), ...u32(0), ...u32(0), ...Array(32).fill(fill)]); }
function address(fill: number): string {
  const d = decodeScVal(acct(fill));
  if (!d || d.t !== "account") throw new Error("bad account");
  return encodeStellarAccount(d.v);
}
function event(attacker: number, defender: number, ts: number | null | string, round = 1, kind = "attack_resolved_event") {
  return {
    topic: [sym(kind), b64([...u32(3), ...u32(round)]), acct(attacker), acct(defender)],
    value: "",
    ...(ts === null ? {} : { ledgerClosedAt: typeof ts === "string" ? ts : new Date(ts * 1000).toISOString() }),
  };
}
const listed = {
  roundId: 1,
  owners: new Map<string, boolean>([[address(1), false], [address(2), false], [address(3), false]]),
};

describe("attack cooldown timing", () => {
  it("uses the same cooldown constant as the contract", () => {
    const rust = readFileSync(new URL("../../../src/types.rs", import.meta.url), "utf8") as string;
    const m = /pub const ATTACK_PAIR_COOLDOWN_SECS: u64 = ([0-9_]+);/.exec(rust);
    expect(m).not.toBeNull();
    const contract = Number(m![1].replace(/_/g, ""));
    expect(ATTACK_PAIR_COOLDOWN_SECS).toBe(contract);
    expect(V2_ATTACK_PAIR_COOLDOWN_SECS).toBe(contract);
    expect(attackCooldownStatus(LAST, LAST + contract - 1)).not.toBeNull();
    expect(attackCooldownStatus(LAST, LAST + contract)).toBeNull();
  });

  it("blocks until exactly 3600 seconds", () => {
    expect(attackCooldownStatus(LAST, LAST)).toEqual({ remainingSecs: 3600, readyAt: LAST + 3600 });
    expect(attackCooldownStatus(LAST, LAST + 3599)).toEqual({ remainingSecs: 1, readyAt: LAST + 3600 });
    expect(attackCooldownStatus(LAST, LAST + 3599.2)).toEqual({ remainingSecs: 1, readyAt: LAST + 3600 });
    expect(attackCooldownStatus(LAST, LAST + 3600)).toBeNull();
    expect(attackCooldownStatus(LAST, LAST + 3601)).toBeNull();
    expect(formatAttackCooldown("MOBENT", LAST, LAST + 3600)).toBe(ATTACK_COOLDOWN_FALLBACK);
  });

  it("shows the remaining time and the ready clock time", () => {
    expect(formatAttackCooldown("MOBENT", LAST, LAST + 3600 - 220, { timeZone: "America/Los_Angeles" }))
      .toBe("Cooldown: you can raid MOBENT again in 3m 40s (at 2:25 AM)");
    expect(formatRaidCountdown(59.1)).toBe("1m 0s");
    expect(formatRaidCountdown(40)).toBe("40s");
    expect(formatRaidCountdown(3600)).toBe("60m 0s");
  });

  it("corrects for a device clock that is ahead or behind", () => {
    const serverNow = LAST + 3600 - 220;
    for (const skew of [-7200, -300, -1, 0, 1, 300, 7200]) {
      const clientMs = (serverNow + skew) * 1000;
      const data = parseCooldownData({
        cooldowns: [{ id: A, lastAttackAt: LAST }],
        serverNowMs: serverNow * 1000,
        roundId: 1,
      }, clientMs);
      expect(cooldownErrorMessage("MOBENT", A, data, clientMs)).toMatch(/^Cooldown: you can raid MOBENT again in 3m 40s \(at .+\)$/);
      expect(cooldownErrorMessage("MOBENT", A, data, clientMs + 219_000)).toContain("in 1s ");
      expect(cooldownErrorMessage("MOBENT", A, data, clientMs + 220_000)).toBe(ATTACK_COOLDOWN_FALLBACK);
    }
  });

  it("handles a raid timestamp that appears to be in the future", () => {
    expect(attackCooldownStatus(LAST, LAST - 5)?.remainingSecs).toBe(3600);
    expect(attackCooldownStatus(LAST, LAST - 3601)).toBeNull();
    expect(alertTimeAgo(LAST - 30, LAST)).toBe("Just now");
  });

  it("falls back to the original message when the timestamp is missing or invalid", () => {
    for (const bad of [undefined, null, 0, -1, NaN, Infinity, -Infinity, "1798781100", "", {}, [], true, 1.5, Number.MAX_SAFE_INTEGER]) {
      expect(formatAttackCooldown("MOBENT", bad, LAST)).toBe("You already raided this target within the last hour.");
    }
    expect(cooldownErrorMessage("MOBENT", A, null, LAST * 1000)).toBe(ATTACK_COOLDOWN_FALLBACK);
    const data = parseCooldownData({ cooldowns: [{ id: A }, { id: B, lastAttackAt: LAST }] }, LAST * 1000);
    expect(cooldownErrorMessage("MOBENT", A, data, LAST * 1000)).toBe(ATTACK_COOLDOWN_FALLBACK);
    for (const bad of [null, undefined, 3, "x", [], {}, { cooldowns: "no" }]) {
      expect(parseCooldownData(bad, LAST * 1000).byTarget.size).toBe(0);
    }
    expect(formatAttackCooldown("MOBENT", LAST, LAST, { timeZone: "Not/AZone" })).toBe(ATTACK_COOLDOWN_FALLBACK);
  });

  it("only rewrites cooldown errors", () => {
    expect(isAttackCooldownError(ATTACK_COOLDOWN_FALLBACK)).toBe(true);
    expect(isAttackCooldownError("HostError: Error(Contract, #29)")).toBe(true);
    expect(isAttackCooldownError("AttackCooldownActive")).toBe(true);
    expect(isAttackCooldownError("HostError: Error(Contract, #290)")).toBe(false);
    expect(isAttackCooldownError("HostError: Error(Contract, #28)")).toBe(false);
    expect(isAttackCooldownError("Not enough turns.")).toBe(false);
    expect(isAttackCooldownError(undefined)).toBe(false);
  });
});

describe("relative times", () => {
  it("shows minutes through 59:59 and hours from 60:00", () => {
    expect(alertTimeAgo(LAST + 59, LAST)).toBe("Just now");
    expect(alertTimeAgo(LAST + 60, LAST)).toBe("1m ago");
    expect(alertTimeAgo(LAST + 56 * 60, LAST)).toBe("56m ago");
    expect(alertTimeAgo(LAST + 59 * 60 + 59, LAST)).toBe("59m ago");
    expect(alertTimeAgo(LAST + 3599.999, LAST)).toBe("59m ago");
    expect(alertTimeAgo(LAST + 3600, LAST)).toBe("1h ago");
    expect(alertTimeAgo(LAST + 86400, LAST)).toBe("1d ago");
    expect(formatRelativeActivity(3_599_999, "idle")).toBe("59m ago");
    expect(formatRelativeActivity(3_600_000, "idle")).toBe("1h ago");
    expect(formatPastAttackTime("Jan 1, 1:25 AM", LAST + 3599, LAST)).toBe("Jan 1, 1:25 AM · 59m ago");
    expect(formatPastAttackTime("Jan 1, 1:25 AM", LAST + 3600, LAST)).toBe("Jan 1, 1:25 AM · 1h ago");
    expect(formatPastAttackTime("—", LAST, NaN)).toBe("—");
  });
});

describe("per-target cooldowns from contract events", () => {
  it("keeps cooldowns separate for each target and direction", async () => {
    const events = [
      event(1, 2, LAST - 4000),
      event(1, 2, LAST),
      event(1, 3, LAST - 3600),
      event(2, 1, LAST + 10),
      event(1, 3, LAST + 20, 2), // another round
      event(1, 3, LAST + 30, 1, "scout_event"),
    ];
    const id2 = await rivalId(KEY, 1, address(2));
    const id3 = await rivalId(KEY, 1, address(3));
    const rows = await publicAttackCooldowns(events, listed, address(1), KEY);
    expect(rows).toEqual(expect.arrayContaining([
      { id: id2, lastAttackAt: LAST },
      { id: id3, lastAttackAt: LAST - 3600 },
    ]));
    expect(rows).toHaveLength(2);
    const json = JSON.stringify(rows);
    for (const n of [1, 2, 3]) expect(json).not.toContain(address(n));

    const now = LAST + 100;
    const data = parseCooldownData({ cooldowns: rows, serverNowMs: now * 1000 }, now * 1000);
    expect(cooldownErrorMessage("Two", id2, data, now * 1000)).toContain("in 58m 20s");
    expect(cooldownErrorMessage("Three", id3, data, now * 1000)).toBe(ATTACK_COOLDOWN_FALLBACK);
    expect(cooldownErrorMessage("Four", A, data, now * 1000)).toBe(ATTACK_COOLDOWN_FALLBACK);

    const reverse = await publicAttackCooldowns(events, listed, address(2), KEY);
    expect(reverse).toEqual([{ id: await rivalId(KEY, 1, address(1)), lastAttackAt: LAST + 10 }]);
  });

  it("uses the latest raid regardless of event order", async () => {
    const rows = await publicAttackCooldowns([event(1, 2, LAST), event(1, 2, LAST - 100)], listed, address(1), KEY);
    expect(rows[0].lastAttackAt).toBe(LAST);
  });

  it("omits a target whose raid has no valid ledger time without affecting other targets", async () => {
    for (const missing of [null, "", "not a date"]) {
      const rows = await publicAttackCooldowns(
        [event(1, 2, LAST - 100), event(1, 2, missing), event(1, 3, LAST)],
        listed, address(1), KEY,
      );
      expect(rows).toEqual([{ id: await rivalId(KEY, 1, address(3)), lastAttackAt: LAST }]);
    }
    expect(await publicAttackCooldowns(null, listed, address(1), KEY)).toEqual([]);
    expect(await publicAttackCooldowns([], null, address(1), KEY)).toEqual([]);
    expect(await publicAttackCooldowns([event(1, 2, LAST)], listed, address(1), null)).toEqual([]);
    expect(await publicAttackCooldowns([null, 1, {}, { topic: [1, 2, 3, 4] }], listed, address(1), KEY)).toEqual([]);
  });

  it("reads the real January 1 Testnet raids", async () => {
    const fx = JSON.parse(readFileSync(new URL("./fixtures/live-attack-events.json", import.meta.url), "utf8")) as {
      rpcEvents: unknown[];
    };
    const mobent = "GAJ7YF7FTIH7IE546PUI2BLU654AL7CQWLEHLSODC6J3MUJJOUW3RPJT";
    const stoned = "GBNOHCZVMUG7G4ORBGGJYMSKIC3QV62QRZZ4RTUUCV5VJ7RY333W6XPG";
    const real = { roundId: 1, owners: new Map([[mobent, false], [stoned, false]]) };
    const rows = await publicAttackCooldowns(fx.rpcEvents, real, stoned, KEY);
    expect(rows).toContainEqual({
      id: await rivalId(KEY, 1, mobent),
      lastAttackAt: Date.parse("2027-01-01T08:25:08Z") / 1000,
    });
  });

  it("refreshes only the existing same-origin feed and fails safely", async () => {
    const ok = vi.fn(async () => new Response(JSON.stringify({
      cooldowns: [{ id: A, lastAttackAt: LAST }], serverNowMs: LAST * 1000,
    }), { status: 200 }));
    const data = await fetchCooldownData(ok as unknown as typeof fetch);
    expect(data?.byTarget.get(A)).toBe(LAST);
    expect(ok).toHaveBeenCalledTimes(1);
    expect((ok.mock.calls[0] as unknown[])[0]).toBe("/api/auth?feed=1");

    expect(await fetchCooldownData((async () => new Response("no", { status: 500 })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchCooldownData((async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toBeNull();
    expect(await fetchCooldownData((async () => new Response("not json")) as unknown as typeof fetch)).toBeNull();
    expect(await fetchCooldownData((() => new Promise(() => {})) as unknown as typeof fetch, 10)).toBeNull();
  });
});

describe("Rivals attack panel and Past Attacks", () => {
  const nop = () => {};
  function liveView() {
    const w = createInitialWorld(LAST);
    const base = getFogOfWarView(w);
    const rival = (id: string, name: string): LiveRival => ({
      id, name, rankTier: 5, protectionUntil: 0, wins: 0, losses: 0, settled: false, shielded: false,
    });
    const v = applyLiveRivals({
      ...base,
      now: LAST + 60,
      roundEnd: LAST + 100_000,
      myProtectionActive: false,
      myEnterprise: { ...base.myEnterprise, thugs: 10, settled: false },
      revengeExpiryByTarget: {},
    }, [rival(A, "MOBENT"), rival(B, "Other Rival")]);
    return { w, v };
  }
  function launchButton(html: string): string {
    const buttons = html.match(/<button[^>]*class="btn btn-crimson"[^>]*>[\s\S]*?<\/button>/g) ?? [];
    const launch = buttons.find((b) => /Launch |Cooldown · |Target Protected|Protected by Rank|Hire /.test(b));
    expect(launch).toBeDefined();
    return launch!;
  }

  it("disables Launch with a countdown only while that target is cooling down", () => {
    const { v } = liveView();
    const now = LAST + 3600 - 220;
    vi.useFakeTimers();
    vi.setSystemTime(now * 1000);
    const render = (map: [string, number][], revenge: Record<string, number> = {}) =>
      renderToStaticMarkup(React.createElement(TargetsPanel, {
        view: v, onScout: nop, onAttack: nop, revengeExpiryByTarget: revenge,
        cooldownData: { byTarget: new Map(map), offsetMs: 0, roundId: 1 },
      }));

    const active = render([[A, LAST]]);
    expect(active).toContain('data-testid="attack-cooldown"');
    expect(active).toContain("Cooldown: you can raid MOBENT again in 3m 40s");
    expect(launchButton(active)).toContain("Cooldown · 3m 40s");
    expect(launchButton(active).split(">")[0]).toContain('disabled=""');

    const other = render([[B, LAST]]);
    expect(other).not.toContain('data-testid="attack-cooldown"');
    expect(launchButton(other)).toContain("Launch ");
    expect(launchButton(other).split(">")[0]).not.toContain('disabled=""');

    expect(render([])).not.toContain('data-testid="attack-cooldown"');

    const revenge = render([[A, LAST]], { [A]: LAST + 10_000 });
    expect(revenge).toContain("Launch Revenge");
    expect(revenge).not.toContain('data-testid="attack-cooldown"');

    vi.setSystemTime((LAST + 3600) * 1000);
    const ready = render([[A, LAST]]);
    expect(ready).not.toContain('data-testid="attack-cooldown"');
    expect(launchButton(ready).split(">")[0]).not.toContain('disabled=""');
  });

  it("shows live Past Attacks in minutes until a full hour", () => {
    const { w } = liveView();
    const history = [{
      id: "x", timestamp: LAST, attackerId: "a", attackerName: "MOBENT", attackerTier: 1 as const,
      defenderId: "b", defenderName: "Other Rival", defenderTier: 1 as const,
      method: "driveby" as const, outcome: "defender_held" as const, usdcLootedStroops: 0n,
      attackerLosses: { hitmen: 0, thugs: 0, bodyguards: 0 },
      defenderLosses: { hitmen: 0, thugs: 0, bodyguards: 0 },
    }];
    const render = (age: number) => renderToStaticMarkup(React.createElement(LiveActivityPanel, {
      view: getFogOfWarView(w), history,
      presence: buildPresenceView(w, {}, LAST * 1000, w.activeProfileId, { demoSimulation: false }),
      relativeNow: LAST + age,
    }));
    expect(render(3599)).toContain("59m ago");
    expect(render(3600)).toContain("1h ago");
  });
});

describe("formatter fuzzing", () => {
  it("never produces invalid countdowns or premature hour labels", () => {
    let seed = 20270101;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    for (let i = 0; i < 5000; i++) {
      const last = 1_600_000_000 + Math.floor(rnd() * 400_000_000);
      const age = Math.floor(rnd() * 200_000) - 1000 + (i % 2 ? rnd() : 0);
      const now = last + age;
      const msg = formatAttackCooldown("MOBENT", last, now, { timeZone: "America/Los_Angeles" });
      const rel = alertTimeAgo(now, last);
      expect(msg).not.toMatch(/NaN|Infinity|Invalid|undefined|null/);
      expect(rel).not.toMatch(/NaN|Infinity|-/);

      if (age >= 3600) expect(msg).toBe(ATTACK_COOLDOWN_FALLBACK);
      else {
        const m = /^Cooldown: you can raid MOBENT again in (?:(\d+)m )?(\d+)s \(at \d{1,2}:\d{2} [AP]M\)$/.exec(msg);
        expect(m, msg).not.toBeNull();
        const secs = Number(m![1] ?? 0) * 60 + Number(m![2]);
        expect(secs).toBeGreaterThan(0);
        expect(secs).toBeLessThanOrEqual(3600);
        expect(Number(m![2])).toBeLessThan(60);
        expect(secs).toBe(Math.min(3600, Math.ceil(3600 - age)));
      }
      if (age >= 60 && age < 3600) expect(rel).toBe(Math.floor(age / 60) + "m ago");
      else if (age >= 3600 && age < 86400) expect(rel).toMatch(/^\d+h ago$/);
    }
  }, 30_000);

  it("tolerates arbitrary and extreme formatter inputs", () => {
    const junk: unknown[] = [
      undefined, null, NaN, Infinity, -Infinity, 0, -0, -1, 0.0001, 1, 59.99, 60, 3599.999,
      3600, 1e20, Number.MAX_VALUE, Number.MIN_VALUE, "", "12", "<script>", {}, [], true, 10n, Symbol("x"),
    ];
    for (const a of junk) {
      expect(() => formatRaidCountdown(a)).not.toThrow();
      const c = formatRaidCountdown(a);
      expect(typeof c).toBe("string");
      expect(c).not.toMatch(/NaN|Infinity|undefined/);
      for (const b of [LAST, NaN, Infinity, -Infinity, 0]) {
        const msg = formatAttackCooldown(a as string, a, b);
        expect(typeof msg).toBe("string");
        expect(msg).not.toMatch(/NaN|Invalid Date/);
        expect(formatAttackCooldown("MOBENT", LAST, b)).not.toMatch(/NaN|Invalid Date/);
      }
      if (typeof a === "number") {
        expect(alertTimeAgo(a, LAST)).not.toMatch(/NaN|Infinity|-/);
        expect(alertTimeAgo(LAST, a)).not.toMatch(/NaN|Infinity|-/);
      }
    }
  });
});
