import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  PROTECTION_DURATION_SECS,
  REVENGE_WINDOW_SECS,
} from "../src/engine/constants";
import {
  advanceTime,
  attackEnterprise,
  createInitialWorld,
  getFogOfWarView,
} from "../src/engine/gameEngine";
import { buildPresenceView } from "../src/engine/presence";
import { LiveActivityPanel } from "../src/components/LiveActivityPanel";
import { GuidePanel } from "../src/components/GuidePanel";
import { liveRevengeMap, parseLiveRevenges } from "../src/engine/liveFeed";
import { decodePendingRevenges, publicRevenges } from "../api/_lib/hireState";
import { rivalId } from "../api/_lib/rivalTargets";
import { decodeAccountId } from "../api/_lib/txGuard";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync } from "node:fs";
const themeCss = readFileSync(new URL("../src/styles/theme.css", import.meta.url), "utf8");
const appSrc = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");

const T0 = 1_700_000_000;
const CRIMSON = "ent_crimson_cartel";
const HARBOR = "ent_harbor_syndicate";
const KEY = new Uint8Array(32).fill(7);

// Deterministic pseudo-random generator for fuzz-style tests.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function account(n: number): string {
  // Build a valid G... address from 32 bytes derived from n.
  const raw = new Uint8Array(32);
  for (let i = 0; i < 32; i++) raw[i] = (n * 31 + i * 17 + 3) & 0xff;
  const payload = new Uint8Array(35);
  payload[0] = 6 << 3;
  payload.set(raw, 1);
  let crc = 0;
  for (const b of payload.subarray(0, 33)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  payload[33] = crc & 0xff;
  payload[34] = crc >> 8;
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0, out = "";
  for (const b of payload) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32[(value >>> bits) & 31];
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

// Minimal XDR encoder for Vec<PendingRevenge>.
function encPending(rows: { attacker: string; expiresAt: number }[] | null, opts: { contract?: boolean } = {}): string {
  const bytes: number[] = [];
  const u32 = (n: number) => bytes.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const sym = (s: string) => {
    u32(15);
    u32(s.length);
    for (const c of s) bytes.push(c.charCodeAt(0));
    while (bytes.length % 4) bytes.push(0);
  };
  if (rows === null) {
    u32(16);
    u32(0);
  } else {
    u32(16);
    u32(1);
    u32(rows.length);
    for (const r of rows) {
      u32(17);
      u32(1);
      u32(2);
      sym("attacker");
      u32(18);
      u32(opts.contract ? 1 : 0);
      if (!opts.contract) u32(0);
      bytes.push(...decodeAccountId(r.attacker)!);
      sym("expires_at");
      u32(5);
      u32(Math.floor(r.expiresAt / 2 ** 32));
      u32(r.expiresAt >>> 0);
    }
  }
  return btoa(String.fromCharCode(...bytes));
}

describe("N1: Past Attacks revenge label follows the current revenge map", () => {
  function setup() {
    let w = createInitialWorld(T0, { seedHistory: false });
    w = advanceTime(w, PROTECTION_DURATION_SECS + 10);
    w.enterprises[CRIMSON].turns = 20;
    w.enterprises[HARBOR].turns = 20;
    w.enterprises[CRIMSON].thugs = 40;
    w.enterprises[HARBOR].thugs = 40;
    return w;
  }
  const render = (w: ReturnType<typeof setup>, viewer: string) => {
    const view = getFogOfWarView(w, viewer);
    return renderToStaticMarkup(
      <LiveActivityPanel
        view={view}
        history={w.attackHistory ?? []}
        presence={buildPresenceView(w, {}, T0 * 1000, viewer)}
        revengeExpiryByTarget={view.revengeExpiryByTarget}
        onRevenge={() => {}}
      />
    );
  };

  it("shows Revenge ready before use and removes it after the revenge is used", () => {
    let w = setup();
    w = attackEnterprise(w, CRIMSON, HARBOR, "drive_by", { hitmen: 0, thugs: 10, bodyguards: 0 }).world;
    const before = render(w, HARBOR);
    expect(before).toContain("Revenge ready");
    expect(before).toContain('data-testid="raid-feed-revenge-btn"');

    w = attackEnterprise(w, HARBOR, CRIMSON, "drive_by", { hitmen: 0, thugs: 10, bodyguards: 0 }).world;
    expect(w.attackHistory?.[0].revengeUsed).toBe(true);
    const after = render(w, HARBOR);
    expect(after).not.toContain("Revenge ready");
    expect(after).not.toContain('data-testid="raid-feed-revenge-btn"');
    // The revenge hit grants no counter-revenge to the original attacker.
    expect(render(w, CRIMSON)).not.toContain("Revenge ready");
  });

  it("drops the label once the 12-hour window has expired", () => {
    let w = setup();
    w = attackEnterprise(w, CRIMSON, HARBOR, "drive_by", { hitmen: 0, thugs: 10, bodyguards: 0 }).world;
    w = advanceTime(w, REVENGE_WINDOW_SECS + 1);
    const html = render(w, HARBOR);
    expect(html).not.toContain("Revenge ready");
  });

  it("still uses the stored expiry when no revenge map is provided", () => {
    let w = setup();
    w = attackEnterprise(w, CRIMSON, HARBOR, "drive_by", { hitmen: 0, thugs: 10, bodyguards: 0 }).world;
    const view = getFogOfWarView(w, HARBOR);
    const html = renderToStaticMarkup(
      <LiveActivityPanel view={view} history={w.attackHistory ?? []} presence={buildPresenceView(w, {}, T0 * 1000, HARBOR)} />
    );
    expect(html).toContain("Revenge ready");
  });
});

describe("N2: live revenge comes from the contract's get_pending_revenges", () => {
  const viewer = account(1);
  const a = account(2);
  const b = account(3);
  const now = 1_800_000_000;

  it("decodes Vec<PendingRevenge> and rejects malformed XDR", () => {
    const xdr = encPending([{ attacker: a, expiresAt: now + 100 }, { attacker: b, expiresAt: now + 200 }]);
    expect(decodePendingRevenges(xdr)).toEqual([
      { attacker: a, expiresAt: now + 100 },
      { attacker: b, expiresAt: now + 200 },
    ]);
    expect(decodePendingRevenges(encPending([]))).toEqual([]);
    expect(decodePendingRevenges(encPending(null))).toBeNull();
    expect(decodePendingRevenges("not base64!")).toBeNull();
    // A contract address is not a listed rival owner, so it is dropped when mapped.
    const cRows = decodePendingRevenges(encPending([{ attacker: a, expiresAt: now + 5 }], { contract: true }));
    expect(cRows === null || cRows.length === 1).toBe(true);
    expect(decodePendingRevenges(xdr.slice(0, 12))).toBeNull();
    expect(decodePendingRevenges(undefined)).toBeNull();
  });

  it("a revenge hit against you grants no counter-revenge (contract list is empty)", async () => {
    const owners = new Map([[viewer, false], [a, false]]);
    const out = await publicRevenges([], { owners, roundId: 2, now }, viewer, KEY);
    expect(out).toEqual([]);
    expect(liveRevengeMap(parseLiveRevenges(out), new Set(), now)).toEqual({});
  });

  it("expires exactly at 12 hours (expires_at is exclusive)", async () => {
    const owners = new Map([[a, false]]);
    const exp = now + REVENGE_WINDOW_SECS;
    const rows = [{ attacker: a, expiresAt: exp }];
    const active = await publicRevenges(rows, { owners, roundId: 2, now: exp - 1 }, viewer, KEY);
    expect(active).toHaveLength(1);
    const id = await rivalId(KEY, 2, a);
    expect(active[0]).toEqual({ id, expiresAt: exp });
    expect(await publicRevenges(rows, { owners, roundId: 2, now: exp }, viewer, KEY)).toEqual([]);
    expect(liveRevengeMap(active, null, exp - 1)).toEqual({ [id]: exp });
    expect(liveRevengeMap(active, null, exp)).toEqual({});
  });

  it("a previous round's revenge never maps onto the current round's rival ids", async () => {
    const owners = new Map([[a, false]]);
    const old = await publicRevenges([{ attacker: a, expiresAt: now + 1000 }], { owners, roundId: 1, now }, viewer, KEY);
    const currentId = await rivalId(KEY, 2, a);
    expect(old[0].id).not.toBe(currentId);
    // Client keeps only ids that are in the current rivals list.
    expect(liveRevengeMap(parseLiveRevenges(old), new Set([currentId]), now)).toEqual({});
    // An attacker no longer listed in the current round is dropped server-side.
    expect(await publicRevenges([{ attacker: b, expiresAt: now + 1000 }], { owners, roundId: 2, now }, viewer, KEY)).toEqual([]);
  });

  it("keys by address, so two rivals with the same name never share a revenge", async () => {
    const owners = new Map([[a, false], [b, false]]);
    const out = await publicRevenges([{ attacker: a, expiresAt: now + 500 }], { owners, roundId: 2, now }, viewer, KEY);
    const idA = await rivalId(KEY, 2, a);
    const idB = await rivalId(KEY, 2, b);
    expect(out).toEqual([{ id: idA, expiresAt: now + 500 }]);
    expect(out.some((r) => r.id === idB)).toBe(false);
    expect(JSON.stringify(out)).not.toMatch(/G[A-Z2-7]{55}/);
  });

  it("revenge used once: after the contract removes it, the map is empty", async () => {
    const owners = new Map([[a, false]]);
    const granted = await publicRevenges([{ attacker: a, expiresAt: now + 500 }], { owners, roundId: 2, now }, viewer, KEY);
    expect(granted).toHaveLength(1);
    const consumed = await publicRevenges([], { owners, roundId: 2, now: now + 10 }, viewer, KEY);
    expect(consumed).toEqual([]);
  });

  it("never returns the viewer's own id and keeps the latest expiry per rival", async () => {
    const owners = new Map([[viewer, false], [a, false]]);
    const out = await publicRevenges(
      [{ attacker: viewer, expiresAt: now + 900 }, { attacker: a, expiresAt: now + 100 }, { attacker: a, expiresAt: now + 300 }],
      { owners, roundId: 2, now }, viewer, KEY
    );
    expect(out).toEqual([{ id: await rivalId(KEY, 2, a), expiresAt: now + 300 }]);
  });

  it("client parser drops malformed rows and anything carrying an address", () => {
    const id = "r_" + "A".repeat(22);
    expect(parseLiveRevenges(null)).toEqual([]);
    expect(parseLiveRevenges([{ id, expiresAt: 5 }])).toEqual([{ id, expiresAt: 5 }]);
    expect(parseLiveRevenges([{ id: a, expiresAt: 5 }])).toEqual([]);
    expect(parseLiveRevenges([{ id, expiresAt: 5, attacker: a }])).toEqual([]);
    expect(parseLiveRevenges([{ id, expiresAt: -1 }, { id, expiresAt: 1.5 }, { id, expiresAt: "5" }, null, 3])).toEqual([]);
  });

  it("App no longer infers live revenge from the attack feed", () => {
    expect(appSrc).toContain("liveRevengeMap(liveRevenges");
    expect(appSrc).not.toContain("latestOutgoingByName");
    expect(appSrc).not.toContain("byName.get(e.attackerName)");
  });

  it("fuzz: random contract lists, rounds and clocks never leak addresses or show stale rights", async () => {
    const rand = rng(12345);
    const accounts = Array.from({ length: 8 }, (_, i) => account(10 + i));
    for (let n = 0; n < 2000; n++) {
      const roundId = 1 + Math.floor(rand() * 4);
      const listedRound = 1 + Math.floor(rand() * 4);
      const owners = new Map<string, boolean>();
      for (const acc of accounts) if (rand() < 0.7) owners.set(acc, false);
      const rows = Array.from({ length: Math.floor(rand() * 10) }, () => ({
        attacker: rand() < 0.1 ? viewer : accounts[Math.floor(rand() * accounts.length)],
        expiresAt: now + Math.floor((rand() - 0.5) * 2 * REVENGE_WINDOW_SECS),
      }));
      const out = await publicRevenges(rows, { owners, roundId, now }, viewer, KEY);
      const json = JSON.stringify(out);
      expect(json).not.toMatch(/G[A-Z2-7]{55}/);
      const ids = new Set<string>();
      for (const acc of accounts) if (owners.has(acc)) ids.add(await rivalId(KEY, listedRound, acc));
      const map = liveRevengeMap(parseLiveRevenges(out), ids, now);
      for (const [id, exp] of Object.entries(map)) {
        expect(exp).toBeGreaterThan(now);
        expect(ids.has(id)).toBe(true);
        // Every shown right must correspond to a listed, unexpired contract row.
        let found = false;
        for (const r of rows) {
          if (r.attacker !== viewer && owners.has(r.attacker) && r.expiresAt === exp && (await rivalId(KEY, roundId, r.attacker)) === id) found = true;
        }
        expect(found).toBe(true);
      }
      if (roundId !== listedRound) expect(Object.keys(map)).toHaveLength(0);
      const expected = new Set<string>();
      if (roundId === listedRound) {
        for (const r of rows) if (r.attacker !== viewer && owners.has(r.attacker) && r.expiresAt > now) expected.add(await rivalId(KEY, roundId, r.attacker));
      }
      expect(new Set(Object.keys(map))).toEqual(expected);
    }
  });
});

describe("Leaderboard grid CSS is present", () => {
  it("defines the tier leaderboard grid and five columns on wide screens", () => {
    expect(themeCss).toMatch(/\.tier-leaderboard-grid \{[^}]*display: grid/);
    expect(themeCss).toMatch(/\.tier-leaderboard-grid \{ grid-template-columns: repeat\(5/);
  });
});

describe("N3 & N4: guide tables and footer tap targets", () => {
  it("guide table wrappers are focusable labelled regions and every cell has a data-label", () => {
    const html = renderToStaticMarkup(<GuidePanel onNavigate={() => {}} />);
    const wraps = html.match(/<div class="guide-table-wrap"[^>]*>/g) ?? [];
    expect(wraps).toHaveLength(3);
    for (const w of wraps) {
      expect(w).toContain('role="region"');
      expect(w).toContain('tabindex="0"');
      expect(w).toMatch(/aria-label="[^"]+"/);
    }
    const tds = html.match(/<td[^>]*>/g) ?? [];
    expect(tds.length).toBeGreaterThan(30);
    for (const td of tds) expect(td).toContain("data-label=");
  });

  it("stacks guide tables on phones and gives footer links 44px targets", () => {
    expect(themeCss).toMatch(/@container \(max-width: 720px\)[\s\S]*content: attr\(data-label\)/);
    expect(themeCss).toMatch(/\.footer-link \{[^}]*min-height: 44px/);
  });
});
