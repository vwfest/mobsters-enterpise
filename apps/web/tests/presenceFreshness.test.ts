import { afterEach, describe, expect, it, vi } from "vitest";
import { createPresenceHandler } from "../api/presence";
import { createRateLimiter, type ApiResponse } from "../api/_lib/supabase";
import { deriveKey, issueSessionToken, opaqueIdFor } from "../api/_lib/auth";
import { issueGoogleSession } from "../api/_lib/googleJwt";
import { decodePresenceId, encodePresenceId, parsePresenceTime, presencePrefix } from "../api/_lib/presenceScope";
import { fetchRemotePresence, mergeRemotePresenceIntoView, postPresenceHeartbeat, type RemotePresencePlayer } from "../src/engine/liveSync";
import { filterRemotePresence, parsePresenceTime as clientParseTime } from "../src/engine/remotePresenceFilter";
import {
  buildPresenceView, dedupePresenceEntries, IDLE_WINDOW_MS, loadPresence, ONLINE_WINDOW_MS, PRESENCE_KEY,
  pruneCurrentPresence, recordHeartbeat, syncStoredPresence, type PresenceView,
} from "../src/engine/presence";
import { createInitialWorld, createProfile, deleteProfile } from "../src/engine/gameEngine";
import { ONE_USDC } from "../src/engine/constants";
import { LEGACY_V1_CONTRACT_ID, TESTNET_MANIFEST } from "../src/engine/testnet";

const NOW = Date.parse("2027-01-01T08:00:00.000Z");
const CURRENT = TESTNET_MANIFEST.contractId;
const GOOGLE = "123e4567-e89b-42d3-a456-426614174000";
const ENV = () => ({
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test_service_role_key_placeholder",
  ME_SESSION_SECRET: "test-session-secret-0123456789abcdef",
});
const iso = (ms: number) => new Date(ms).toISOString();

// Checksummed Stellar public keys so wallet session verification accepts them.
function wallet(n: number): string {
  const bytes = new Uint8Array(35);
  bytes[0] = 6 << 3;
  new DataView(bytes.buffer).setUint32(1, n);
  let crc = 0;
  for (let i = 0; i < 33; i++) {
    crc ^= bytes[i] << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  bytes[33] = crc & 255;
  bytes[34] = crc >> 8;
  let bits = 0, value = 0, out = "";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

type Row = Record<string, any>;

async function fixture() {
  const prefix = await presencePrefix();
  const oldPrefix = await presencePrefix(LEGACY_V1_CONTRACT_ID);
  const db = { presence: [] as any[], users: [] as Row[], calls: [] as { url: URL; method: string }[], ignoreFilters: true, failUsers: false };
  const clock = { now: NOW };
  const row = (identity: string, age = 0, extra: Row = {}): Row => ({
    player_id: encodePresenceId(identity, prefix),
    enterprise_name: "Stored name",
    rank_tier: 2,
    network_mode: "testnet",
    last_seen_at: iso(NOW - age),
    ...extra,
  });
  const addUser = (n: number) => {
    const w = wallet(n);
    db.users.push({ wallet_address: w, google_user_id: null, username: "Player" + n, created_at: iso(NOW - 86_400_000) });
    return w;
  };
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const method = init?.method ?? "GET";
    db.calls.push({ url, method });
    const q = url.searchParams;
    if (url.pathname.endsWith("/me_presence")) {
      if (method === "GET") {
        let rows = db.presence;
        if (!db.ignoreFilters) {
          const pattern = q.get("player_id") ?? "";
          const wanted = pattern.replace(/^like\./, "").replace(/\*$/, "");
          rows = rows.filter((r) => r && typeof r.player_id === "string" && r.player_id.startsWith(wanted));
          for (const f of q.getAll("last_seen_at")) {
            const dot = f.indexOf(".");
            const op = f.slice(0, dot), t = Date.parse(f.slice(dot + 1));
            rows = rows.filter((r) => op === "gt" ? Date.parse(r.last_seen_at) > t : Date.parse(r.last_seen_at) <= t);
          }
          if (q.has("network_mode")) rows = rows.filter((r) => "eq." + r.network_mode === q.get("network_mode"));
          const offset = Number(q.get("offset") ?? 0);
          return json(rows.slice(offset, offset + Number(q.get("limit") ?? 100)));
        }
        return json(Number(q.get("offset") ?? 0) === 0 ? rows : []);
      }
      if (method === "POST") {
        const body = JSON.parse(String(init?.body));
        // Enforce the actual Supabase constraints.
        if (!/^[A-Za-z0-9_-]{3,80}$/.test(body.player_id)) return json({ error: "check constraint" }, 400);
        const i = db.presence.findIndex((r) => r?.player_id === body.player_id);
        if (i >= 0) db.presence[i] = body; else db.presence.push(body);
        return json([body], 201);
      }
    }
    if (url.pathname.endsWith("/me_usernames") && method === "GET") {
      if (db.failUsers) return json({}, 500);
      let rows = db.users;
      for (const col of ["wallet_address", "google_user_id"]) {
        const f = q.get(col);
        if (!f) continue;
        if (f.startsWith("eq.")) rows = rows.filter((r) => r[col] === f.slice(3));
        else if (f.startsWith("in.(")) {
          const values = f.slice(4, -1).split(",");
          rows = rows.filter((r) => values.includes(r[col]));
        }
      }
      return json(rows);
    }
    return json({}, 404);
  };
  const handler = createPresenceHandler({ env: ENV, fetchImpl, now: () => clock.now, rateLimiter: createRateLimiter(100000) });
  async function call(method = "GET", body?: unknown, cookie?: string, url?: string) {
    let status = 0, data: any = null;
    const res: ApiResponse = {
      setHeader() {},
      status(c: number) { status = c; return res; },
      json(v: unknown) { data = v; },
      end(c?: string) { if (c) data = JSON.parse(c); },
    };
    await handler({ method, body, url, headers: cookie ? { cookie } : {} }, res);
    return { status, data };
  }
  async function walletCookie(w: string) {
    const key = (await deriveKey(ENV(), "session-v1"))!;
    return "me_session=" + await issueSessionToken(key, w, clock.now);
  }
  return { db, clock, prefix, oldPrefix, row, addUser, call, walletCookie, fetchImpl };
}

function remote(id: string, age = 0, extra: Row = {}): RemotePresencePlayer {
  return {
    player_id: id,
    enterprise_name: "Remote " + id,
    rank_tier: 1,
    network_mode: "testnet",
    last_seen_at: iso(NOW - age),
    ...extra,
  } as RemotePresencePlayer;
}
const empty: PresenceView = { entries: [], onlineCount: 0, idleCount: 0 };

class Store {
  map = new Map<string, string>();
  get length() { return this.map.size; }
  key(i: number) {
    if (!(this instanceof Store)) throw new TypeError("Illegal invocation");
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) {
    if (!(this instanceof Store)) throw new TypeError("Illegal invocation");
    this.map.delete(k);
  }
}

afterEach(() => vi.restoreAllMocks());

describe("current v2 presence API", () => {
  it("queries only recent current-contract rows before applying a limit", async () => {
    const f = await fixture();
    const old = f.addUser(1), active = f.addUser(2);
    f.db.ignoreFilters = false;
    for (let i = 0; i < 250; i++) {
      f.db.presence.push({ player_id: "legacy_" + i, enterprise_name: "Old", rank_tier: 1, network_mode: "testnet", last_seen_at: iso(NOW) });
    }
    f.db.presence.push(
      f.row(old, IDLE_WINDOW_MS),
      f.row(active, 0, { player_id: encodePresenceId(active, f.oldPrefix) }),
      f.row(active, 1000),
    );
    const r = await f.call();
    expect(r.status).toBe(200);
    expect(r.data.contract_id).toBe(CURRENT);
    expect(r.data.players.map((p: Row) => p.username)).toEqual(["Player2"]);
    const q = f.db.calls[0].url.searchParams;
    expect(q.get("player_id")).toBe("like." + f.prefix + "*");
    expect(q.getAll("last_seen_at")).toEqual([
      "gt." + iso(NOW - IDLE_WINDOW_MS),
      "lte." + iso(NOW + 60_000),
    ]);
    expect(f.db.presence).toHaveLength(253);
    expect(f.db.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("enforces exact boundaries and future clock-skew limits even if the database returns extra rows", async () => {
    const f = await fixture();
    const ages = [-60_001, -60_000, -1, 0, ONLINE_WINDOW_MS - 1, ONLINE_WINDOW_MS, IDLE_WINDOW_MS - 1, IDLE_WINDOW_MS, IDLE_WINDOW_MS + 1, 86_400_000];
    ages.forEach((age, i) => f.db.presence.push(f.row(f.addUser(i + 1), age)));
    const r = await f.call();
    expect(r.status).toBe(200);
    const players = r.data.players as RemotePresencePlayer[];
    expect(players.map((p) => (p as unknown as Row).username).sort()).toEqual([
      "Player2", "Player3", "Player4", "Player5", "Player6", "Player7",
    ]);
    for (const p of players) expect(Date.parse(p.last_seen_at)).toBeLessThanOrEqual(NOW);
    const view = mergeRemotePresenceIntoView(empty, players, NOW, "viewer");
    const status = (name: string) => view.entries.find((e) => e.name === name)?.status;
    expect(status("Player5")).toBe("online");
    expect(status("Player6")).toBe("idle");
    expect(status("Player7")).toBe("idle");
  });

  it("hides old-contract, unscoped, deleted, retired, and corrupt profiles without exposing private fields", async () => {
    const f = await fixture();
    const good = f.addUser(1);
    const deleted = f.addUser(2);
    f.db.users = f.db.users.filter((u) => u.wallet_address !== deleted);
    const v1 = f.addUser(3);
    const unscoped = f.addUser(4);
    const marked = f.addUser(5);
    const recreated = f.addUser(6);

    // Corrupt variants are distinct identities so they cannot hide the valid row.
    f.db.presence = [
      null, 7, "bad", [], {},
      f.row(good, 1000, { cash: 999, defense_power: 50, is_bot_thief: true, service_key: "secret" }),
      f.row(deleted),
      f.row(v1, 0, { player_id: encodePresenceId(v1, f.oldPrefix) }),
      f.row(unscoped, 0, { player_id: unscoped }),
      f.row(marked, 0, { deleted: true }),
      f.row(recreated, 5000),
    ];
    f.db.users.find((u) => u.wallet_address === recreated)!.created_at = iso(NOW - 1000);
    const corrupt: Row[] = [
      { last_seen_at: null }, { last_seen_at: "not-a-date" }, { last_seen_at: "1" },
      { last_seen_at: NOW }, { last_seen_at: "2027-02-30T08:00:00.000Z" },
      { rank_tier: 0 }, { rank_tier: "2" }, { network_mode: "mainnet" },
      { enterprise_name: "<script>" }, { enterprise_name: "" },
      { contract_id: LEGACY_V1_CONTRACT_ID }, { deleted_at: iso(NOW) }, { retired: true },
    ];
    corrupt.forEach((extra, i) => f.db.presence.push(f.row(f.addUser(20 + i), 0, extra)));

    const r = await f.call();
    expect(r.status).toBe(200);
    expect(r.data.players).toHaveLength(1);
    expect(r.data.players[0].username).toBe("Player1");
    expect(Object.keys(r.data.players[0]).sort()).toEqual([
      "enterprise_name", "last_seen_at", "network_mode", "player_id", "rank_tier", "username",
    ]);
    const text = JSON.stringify(r.data);
    expect(text).not.toContain(good);
    expect(text).not.toContain("secret");
    expect(text).not.toContain("defense_power");

    f.db.failUsers = true;
    const failed = await f.call();
    expect(failed.status).toBe(502);
    expect(failed.data.players).toBeUndefined();
  });

  it("deduplicates independent of order, keeping the newest valid row", async () => {
    const f = await fixture();
    const w = f.addUser(1);
    const rows = [
      f.row(w, 180_000, { rank_tier: 1 }),
      f.row(w, 1000, { rank_tier: 3 }),
      f.row(w, -120_000, { rank_tier: 5 }),
      f.row(w, 5000, { rank_tier: 2 }),
    ];
    for (const input of [rows, [...rows].reverse()]) {
      f.db.presence = input;
      const r = await f.call();
      expect(r.data.players).toHaveLength(1);
      expect(r.data.players[0].rank_tier).toBe(3);
    }
  });

  it("pages past deleted profiles to find active players and caps the result at 100", async () => {
    const f = await fixture();
    f.db.ignoreFilters = false;
    for (let i = 0; i < 200; i++) f.db.presence.push(f.row(wallet(1000 + i)));
    for (let i = 1; i <= 120; i++) f.db.presence.push(f.row(f.addUser(i), i));
    const r = await f.call();
    expect(r.status).toBe(200);
    expect(r.data.players).toHaveLength(100);
    expect(r.data.players[0].username).toBe("Player1");
  });

  it("stores wallet and Google heartbeats under the current contract and preserves public self ids", async () => {
    const f = await fixture();
    const w = f.addUser(1);
    f.db.users.push({ wallet_address: null, google_user_id: GOOGLE, username: "GooglePlayer", created_at: iso(NOW - 1000) });
    const legacy = { player_id: w, enterprise_name: "Legacy", rank_tier: 1, network_mode: "sandbox", last_seen_at: iso(NOW - 86_400_000) };
    f.db.presence.push({ ...legacy });
    const body = { player_id: wallet(99), enterprise_name: "Spoofed", rank_tier: 2, network_mode: "sandbox", contract_id: CURRENT };
    const wc = await f.walletCookie(w);
    const gc = "me_google=" + await issueGoogleSession(ENV(), GOOGLE, NOW);

    expect((await f.call("POST", body, wc)).status).toBe(200);
    const gp = await f.call("POST", body, gc);
    expect(gp.status).toBe(200);
    expect(f.db.presence[0]).toEqual(legacy);
    expect(f.db.presence.slice(1).map((r) => decodePresenceId(r.player_id, f.prefix))).toEqual([w, "google:" + GOOGLE]);

    const key = (await deriveKey(ENV(), "opaque-id-v1"))!;
    const g = await f.call();
    expect(g.data.players.map((p: Row) => p.username).sort()).toEqual(["GooglePlayer", "Player1"]);
    expect(g.data.players.map((p: Row) => p.player_id)).toContain(await opaqueIdFor(key, w));
    expect(gp.data.player.player_id).toBe(await opaqueIdFor(key, "google:" + GOOGLE));
    expect(JSON.stringify(g.data)).not.toContain(GOOGLE);

    const before = JSON.stringify(f.db.presence);
    expect((await f.call("POST", { ...body, contract_id: LEGACY_V1_CONTRACT_ID }, wc)).status).toBe(409);
    expect((await f.call("POST", { ...body, contract_id: null }, wc)).status).toBe(409);
    expect((await f.call("GET", undefined, undefined, "/api/presence?contract_id=" + LEGACY_V1_CONTRACT_ID)).status).toBe(409);
    expect(JSON.stringify(f.db.presence)).toBe(before);

    // Deleting/retiring a profile removes it on the next read without deleting stored data.
    f.db.users = f.db.users.filter((u) => u.google_user_id !== GOOGLE);
    expect((await f.call()).data.players.map((p: Row) => p.username)).toEqual(["Player1"]);
    f.clock.now = NOW + IDLE_WINDOW_MS;
    expect((await f.call()).data.players).toEqual([]);

    for (const id of [w, "google:" + GOOGLE]) {
      const encoded = encodePresenceId(id, f.prefix)!;
      expect(encoded).toMatch(/^[A-Za-z0-9_-]{3,80}$/);
      expect(decodePresenceId(encoded, f.prefix)).toBe(id);
      expect(decodePresenceId(encoded, f.oldPrefix)).toBeNull();
    }
  });

  it("filters by network mode", async () => {
    const f = await fixture();
    f.db.presence.push(f.row(f.addUser(1)), f.row(f.addUser(2), 0, { network_mode: "sandbox" }));
    const r = await f.call("GET", undefined, undefined, "/api/presence?network_mode=sandbox");
    expect(r.data.players.map((p: Row) => p.username)).toEqual(["Player2"]);
  });
});

describe("frontend presence filtering", () => {
  it("applies the same time boundaries locally and remotely", () => {
    const w = createInitialWorld(1_700_000_000);
    const [bot, crimson, harbor] = w.enterpriseOrder;
    const cases: [number, string | undefined][] = [
      [-60_001, undefined], [-60_000, "online"], [0, "online"],
      [ONLINE_WINDOW_MS - 1, "online"], [ONLINE_WINDOW_MS, "idle"],
      [IDLE_WINDOW_MS - 1, "idle"], [IDLE_WINDOW_MS, undefined], [IDLE_WINDOW_MS + 1, undefined],
    ];
    for (const [age, expected] of cases) {
      const local = buildPresenceView(w, { [harbor]: NOW - age }, NOW, crimson);
      expect(local.entries.find((e) => e.id === harbor)?.status).toBe(expected);
      expect(local.entries.find((e) => e.id === bot)).toBeUndefined();
      const merged = mergeRemotePresenceIntoView(empty, [remote("remote_one", age)], NOW, crimson);
      expect(merged.entries[0]?.status).toBe(expected);
      expect(pruneCurrentPresence({ [harbor]: NOW - age }, w, NOW)[harbor]).toBe(expected ? NOW - age : undefined);
    }
  });

  it("drops corrupt, deleted, old-contract rows and keeps the newest duplicate", () => {
    const deletedList: unknown[] = [null, undefined, 3, "x", [], {},
      remote("remote_bad", 0, { last_seen_at: "yesterday" }),
      remote("remote_bad", 0, { last_seen_at: "2026-12-32T00:00:00Z" }),
      remote("remote_bad", 0, { rank_tier: NaN }),
      remote("remote_bad", 0, { network_mode: "other" }),
      remote("remote_bad", 0, { enterprise_name: " " }),
      remote("remote_del", 0, { deleted: true }),
      remote("remote_del", 0, { deleted_at: iso(NOW) }),
      remote("remote_v1", 0, { contract_id: LEGACY_V1_CONTRACT_ID }),
    ];
    const input = [
      ...deletedList,
      remote("remote_dup", 90_000, { enterprise_name: "Older" }),
      remote("remote_dup", 1000, { enterprise_name: "Newer", usdc_balance: 100, is_bot_thief: true }),
      remote("remote_stale", IDLE_WINDOW_MS),
    ];
    for (const rows of [input, [...input].reverse()]) {
      const out = filterRemotePresence(rows, NOW);
      expect(out).toHaveLength(1);
      expect(out[0].enterprise_name).toBe("Newer");
      expect(Object.keys(out[0]).sort()).toEqual(["enterprise_name", "last_seen_at", "network_mode", "player_id", "rank_tier"]);
    }
    const staleLocal: PresenceView = {
      entries: [{ id: "old", name: "Old", rankTier: 1, isSelf: false, status: "online", lastActiveMs: NOW - IDLE_WINDOW_MS, activityLabel: "" }],
      onlineCount: 1, idleCount: 0,
    };
    expect(mergeRemotePresenceIntoView(staleLocal, [], NOW, "me")).toEqual(empty);
  });

  it("accepts only current-contract responses and compensates for the browser clock", async () => {
    const id = "p_" + "a".repeat(22);
    const response = (extra: Row = {}) => async () => new Response(JSON.stringify({
      configured: true, mode: "live", contract_id: CURRENT, server_time: iso(NOW),
      players: [
        remote(id, 30_000),
        remote("p_" + "b".repeat(22), IDLE_WINDOW_MS),
        remote(wallet(1), 0),
      ],
      ...extra,
    }));
    const skewedClient = NOW + 3 * 3_600_000;
    vi.spyOn(Date, "now").mockReturnValue(skewedClient);
    const ok = await fetchRemotePresence(response());
    expect(ok.mode).toBe("live");
    expect(ok.players).toHaveLength(1);
    expect(ok.players[0].player_id).toBe(id);
    expect(Date.parse(ok.players[0].last_seen_at)).toBe(skewedClient - 30_000);
    expect((await fetchRemotePresence(response({ contract_id: LEGACY_V1_CONTRACT_ID }))).players).toEqual([]);
    expect((await fetchRemotePresence(response({ contract_id: undefined }))).players).toEqual([]);
    expect((await fetchRemotePresence(response({ server_time: "bad" }))).players).toEqual([]);

    let sent: Row = {};
    await postPresenceHeartbeat({ player_id: "abc", enterprise_name: "Name", rank_tier: 1, network_mode: "testnet" }, async (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ configured: true, mode: "live" }));
    });
    expect(sent.contract_id).toBe(CURRENT);
  });

  it("persists pruning of deleted, expired, and legacy local presence", () => {
    let w = createInitialWorld(1_700_000_000);
    w = createProfile(w, "Temporary Crew", 10n * ONE_USDC);
    const temporary = w.enterpriseOrder[w.enterpriseOrder.length - 1];
    const harbor = "ent_harbor_syndicate";
    const crimson = "ent_crimson_cartel";
    const store = new Store();
    store.setItem(PRESENCE_KEY, JSON.stringify({
      version: 1,
      beats: { [temporary]: NOW - 1000, [harbor]: NOW - IDLE_WINDOW_MS, [crimson]: NOW - 5000 },
    }));
    store.setItem("mobsters_enterpise_presence_v1", "{}");
    store.setItem("mobsters_enterpise_presence_v1_oldv1", "{}");
    store.setItem("mobsters_enterpise_presence_v1_judges", "{}");
    store.setItem("unrelated", "keep");

    w = deleteProfile(w, temporary);
    syncStoredPresence(w, NOW, store);
    expect(loadPresence(store)).toEqual({ [crimson]: NOW - 5000 });
    expect(JSON.parse(store.getItem(PRESENCE_KEY)!)).toMatchObject({ version: 2, contract_id: CURRENT });
    expect(store.getItem("mobsters_enterpise_presence_v1")).toBeNull();
    expect(store.getItem("mobsters_enterpise_presence_v1_oldv1")).toBeNull();
    expect(store.getItem("mobsters_enterpise_presence_v1_judges")).toBe("{}");
    expect(store.getItem("unrelated")).toBe("keep");

    recordHeartbeat(harbor, NOW, store, w);
    expect(loadPresence(store)).toEqual({ [crimson]: NOW - 5000, [harbor]: NOW });

    store.setItem(PRESENCE_KEY, JSON.stringify({ version: 2, contract_id: LEGACY_V1_CONTRACT_ID, beats: { [harbor]: NOW } }));
    expect(loadPresence(store)).toEqual({});

    const oldWorld = Object.assign({}, w, { contract_id: LEGACY_V1_CONTRACT_ID });
    expect(buildPresenceView(oldWorld, { [harbor]: NOW }, NOW, crimson)).toEqual(empty);
  });

  it("FUZZ: arbitrary rows never throw and valid public entries remain unique", () => {
    let seed = 0x1234abcd;
    const rnd = () => {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    };
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    const junk: unknown[] = [null, undefined, false, 0, -1, NaN, Infinity, "", "bad", [], {}, { toString: null }];
    for (let round = 0; round < 50; round++) {
      const rows: unknown[] = [];
      for (let i = 0; i < 200; i++) {
        if (rnd() < 0.1) { rows.push(pick(junk)); continue; }
        const r: Row = { ...remote("player_" + Math.floor(rnd() * 40), 0) };
        r.last_seen_at = rnd() < 0.1 ? pick(junk) : iso(NOW + Math.floor(rnd() * 1_200_000) - 900_000);
        if (rnd() < 0.1) r.contract_id = LEGACY_V1_CONTRACT_ID;
        if (rnd() < 0.05) r.deleted = true;
        if (rnd() < 0.05) r[pick(["player_id", "enterprise_name", "rank_tier", "network_mode"])] = pick(junk);
        r.private_cash = 123456;
        rows.push(r);
      }
      const out = filterRemotePresence(rows, NOW);
      expect(new Set(out.map((p) => p.player_id)).size).toBe(out.length);
      for (const p of out) {
        const age = NOW - Date.parse(p.last_seen_at);
        expect(age).toBeGreaterThanOrEqual(0);
        expect(age).toBeLessThan(IDLE_WINDOW_MS);
        expect(p).not.toHaveProperty("private_cash");
        expect(rows.some((raw) => {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
          const r = raw as Row;
          return r.player_id === p.player_id && !r.deleted && r.contract_id === undefined &&
            typeof r.last_seen_at === "string" && Math.min(Date.parse(r.last_seen_at), NOW) === Date.parse(p.last_seen_at);
        })).toBe(true);
      }
      expect(filterRemotePresence([...rows].reverse(), NOW).map((p) => [p.player_id, p.last_seen_at]).sort())
        .toEqual(out.map((p) => [p.player_id, p.last_seen_at]).sort());
    }
    for (const t of [null, {}, 1, "", "2027-01-01", "2027-01-01T00:00:00", "2027-13-01T00:00:00Z", "2027-01-01T24:00:00Z"]) {
      expect(parsePresenceTime(t)).toBeNull();
      expect(clientParseTime(t)).toBeNull();
    }
    const hostile = Object.defineProperty({}, "player_id", { get() { throw new Error("bad row"); } });
    expect(filterRemotePresence([hostile, remote("remote_ok")], NOW)).toHaveLength(1);
  });

  it("STRESS: filters 100,000 client rows and handles many server rows", async () => {
    const rows: unknown[] = [];
    for (let i = 0; i < 100_000; i++) {
      const kind = i % 5;
      if (kind === 0) rows.push(null);
      else if (kind === 1) rows.push(remote("player_" + (i % 2000), IDLE_WINDOW_MS));
      else if (kind === 2) rows.push(remote("player_" + (i % 2000), 0, { contract_id: LEGACY_V1_CONTRACT_ID }));
      else rows.push(remote("player_" + (i % 2000), i % 1000));
    }
    const start = performance.now();
    const out = filterRemotePresence(rows, NOW);
    const merged = mergeRemotePresenceIntoView(empty, out as RemotePresencePlayer[], NOW, "viewer");
    const elapsed = performance.now() - start;
    expect(out).toHaveLength(800);
    expect(merged.entries).toHaveLength(800);
    expect(elapsed).toBeLessThan(10_000);

    const f = await fixture();
    for (let i = 1; i <= 300; i++) {
      const w = f.addUser(i);
      f.db.presence.push(f.row(w, i % 3 === 0 ? IDLE_WINDOW_MS : i));
      f.db.presence.push(f.row(w, i % 3 === 0 ? IDLE_WINDOW_MS : i + 1000));
    }
    const r = await f.call();
    expect(r.status).toBe(200);
    expect(r.data.players).toHaveLength(100);
    expect(new Set(r.data.players.map((p: Row) => p.player_id)).size).toBe(100);
  });
});

describe("reported Live tab screenshot and duplicate names", () => {
  it("removes the six reported legacy rows and reports only the signed-in Google viewer as online", () => {
    const w = createInitialWorld(1_700_000_000);
    const local = buildPresenceView(w, {}, NOW, w.activeProfileId);
    const self = { ...local.entries.find((e) => e.isSelf)!, name: "Stonedstallone", rankTier: 5 as const };
    const legacy = [
      remote("p_aaaaaaaaaaaaaaaaaaaaa1", 86_400_000, { enterprise_name: "QA_Test_3_1230" }),
      remote("p_aaaaaaaaaaaaaaaaaaaaa2", 86_400_000, { enterprise_name: "QA_Test_2_1230" }),
      remote("p_aaaaaaaaaaaaaaaaaaaaa3", 86_400_000, { enterprise_name: "QA_Test_1_1230" }),
      remote("p_aaaaaaaaaaaaaaaaaaaaa4", 86_400_000, { enterprise_name: "WarGames", rank_tier: 5 }),
      remote("p_aaaaaaaaaaaaaaaaaaaaa5", 86_400_000, { enterprise_name: "Crimson Cartel" }),
      remote("p_aaaaaaaaaaaaaaaaaaaaa6", 2 * 86_400_000, { enterprise_name: "Crimson Cartel" }),
    ];
    const merged = mergeRemotePresenceIntoView({ entries: [self], onlineCount: 1, idleCount: 0 }, legacy, NOW, self.id);
    expect(merged.entries.map((e) => e.name)).toEqual(["Stonedstallone"]);
    expect(merged.onlineCount).toBe(1);
    expect(merged.idleCount).toBe(0);

    const withOthers = mergeRemotePresenceIntoView(merged, [
      remote("remote_current_1", 10_000, { enterprise_name: "QA_Test_1_0101" }),
      remote("remote_current_2", 180_000, { enterprise_name: "QA_Test_2_0101" }),
    ], NOW, self.id);
    expect(withOthers.entries.map((e) => [e.name, e.status])).toEqual([
      ["Stonedstallone", "online"], ["QA_Test_1_0101", "online"], ["QA_Test_2_0101", "idle"],
    ]);
    expect(withOthers.onlineCount).toBe(2);
    expect(withOthers.idleCount).toBe(1);
  });

  it("shows each normalized name once, keeping the viewer or the newest active entry", () => {
    const self: PresenceView["entries"][number] = {
      id: "self", name: "Stonedstallone", rankTier: 5, isSelf: true,
      status: "online", lastActiveMs: NOW - 5000, activityLabel: "Active now",
    };
    const players = [
      remote("remote_old", 180_000, { enterprise_name: "Crimson Cartel", rank_tier: 1 }),
      remote("remote_new", 20_000, { enterprise_name: "  crimson   CARTEL ", rank_tier: 3 }),
      remote("remote_self", 0, { enterprise_name: "stonedstallone" }),
    ];
    for (const rows of [players, [...players].reverse()]) {
      const view = mergeRemotePresenceIntoView(
        { entries: [{ ...self, lastActiveMs: NOW }], onlineCount: 1, idleCount: 0 },
        rows, NOW, self.id,
      );
      expect(view.entries).toHaveLength(2);
      expect(view.entries.find((e) => e.isSelf)?.id).toBe("self");
      expect(view.entries.find((e) => !e.isSelf)?.id).toBe("remote_new");
      expect(view.onlineCount).toBe(view.entries.filter((e) => e.status === "online").length);
      expect(view.onlineCount).toBe(2);
      expect(view.idleCount).toBe(0);
    }
    const preferred = dedupePresenceEntries([
      { ...self, id: "other", isSelf: false, lastActiveMs: NOW },
      self,
    ]);
    expect(preferred.entries.map((e) => e.id)).toEqual(["self"]);
    expect(preferred.onlineCount).toBe(1);
  });

  it("returns one server entry for linked wallet and Google sign-ins with the same username", async () => {
    const f = await fixture();
    const w = wallet(1);
    f.db.users.push({ wallet_address: w, google_user_id: GOOGLE, username: "LinkedPlayer", created_at: iso(NOW - 10_000) });
    f.db.presence.push(f.row(w, 90_000, { rank_tier: 1 }), f.row("google:" + GOOGLE, 1000, { rank_tier: 4 }));
    const r = await f.call();
    expect(r.status).toBe(200);
    expect(r.data.players).toHaveLength(1);
    expect(r.data.players[0]).toMatchObject({ username: "LinkedPlayer", rank_tier: 4 });
  });
});
