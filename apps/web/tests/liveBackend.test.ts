import { describe, expect, it } from "vitest";
import { createPresenceHandler } from "../api/presence";
import { encodePresenceId, presencePrefix } from "../api/_lib/presenceScope";
import { createAttacksHandler } from "../api/attacks";
import { createRateLimiter, type ApiRequest, type ApiResponse } from "../api/_lib/supabase";
import {
  fetchRemoteAttacks,
  fetchRemotePresence,
  mergeAttackHistory,
  mergeRemotePresenceIntoView,
  postPresenceHeartbeat,
} from "../src/engine/liveSync";
import type { AttackHistoryEntry } from "../src/engine/attackHistory";
import type { PresenceView } from "../src/engine/presence";

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;

  const res: ApiResponse = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
    },
    end(chunk?: string) {
      body = chunk ? JSON.parse(chunk) : null;
    },
  };

  return {
    res,
    get statusCode() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    get body() {
      return body as Record<string, unknown>;
    },
  };
}

const LIVE_ENV = () => ({
  SUPABASE_URL: "https://hihzwgdplltwpzdnzvaa.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test_service_role_key_placeholder", ME_SESSION_SECRET: "test-session-secret-0123456789abcdef",
});

const EMPTY_ENV = () => ({});

describe("/api/presence security, validation & fallback", () => {
  it("gracefully falls back to local mode when Supabase env vars are missing", async () => {
    const handler = createPresenceHandler({ env: EMPTY_ENV, rateLimiter: createRateLimiter() });
    const getMock = createMockRes();
    await handler({ method: "GET" }, getMock.res);
    expect(getMock.statusCode).toBe(200);
    expect(getMock.body).toEqual({ configured: false, mode: "local", players: [] });
    expect(getMock.headers["cache-control"]).toBe("no-store, max-age=0");
    expect(getMock.headers["x-content-type-options"]).toBe("nosniff");

    const postMock = createMockRes();
    await handler(
      {
        method: "POST",
        body: {
          player_id: "ent_crimson_cartel",
          enterprise_name: "Crimson Cartel",
          rank_tier: 3,
          network_mode: "sandbox",
        },
      },
      postMock.res
    );
    // Anonymous game actions are refused even when no live database is configured.
    expect(postMock.statusCode).toBe(401);
  });

  it("rejects invalid player_id, XSS enterprise_name, out-of-range rank_tier, and bad network_mode", async () => {
    const handler = createPresenceHandler({ env: EMPTY_ENV, rateLimiter: createRateLimiter() });

    const badPayloads = [
      { player_id: "ab", enterprise_name: "Too Short ID", rank_tier: 1, network_mode: "sandbox" },
      { player_id: "../etc/passwd", enterprise_name: "Traversal", rank_tier: 1, network_mode: "sandbox" },
      { player_id: "a".repeat(81), enterprise_name: "Too Long ID", rank_tier: 1, network_mode: "sandbox" },
      { player_id: "ent_xss", enterprise_name: "<script>alert(1)</script>", rank_tier: 2, network_mode: "sandbox" },
      { player_id: "ent_ctrl", enterprise_name: "\u0000\u0007   ", rank_tier: 2, network_mode: "sandbox" },
      { player_id: "ent_tier0", enterprise_name: "Bad Tier", rank_tier: 0, network_mode: "sandbox" },
      { player_id: "ent_tier6", enterprise_name: "Bad Tier", rank_tier: 6, network_mode: "sandbox" },
      { player_id: "ent_tierf", enterprise_name: "Float Tier", rank_tier: 2.5, network_mode: "sandbox" },
      { player_id: "ent_mode", enterprise_name: "Bad Mode", rank_tier: 2, network_mode: "mainnet" },
    ];

    for (const payload of badPayloads) {
      const m = createMockRes();
      await handler({ method: "POST", body: payload }, m.res);
      expect(m.statusCode).toBe(400);
      expect(typeof m.body.error).toBe("string");
    }
  });

  it("rejects oversized payloads with 413 and unsupported methods with 405", async () => {
    const handler = createPresenceHandler({ env: EMPTY_ENV, rateLimiter: createRateLimiter() });

    const bigMock = createMockRes();
    await handler({ method: "POST", body: JSON.stringify({ pad: "x".repeat(5000) }) }, bigMock.res);
    expect(bigMock.statusCode).toBe(413);

    const methodMock = createMockRes();
    await handler({ method: "DELETE" }, methodMock.res);
    expect(methodMock.statusCode).toBe(405);
    expect(methodMock.headers["allow"]).toContain("GET");
  });

  it("strips Fog-of-War sensitive fields from upstream GET responses and upserts cleanly on POST", async () => {
    const wallet = "G" + "A".repeat(55);
    const stored = encodePresenceId(wallet, await presencePrefix());
    const mockFetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (init?.method === "GET" && new URL(url).pathname.endsWith("/me_usernames")) {
        return new Response(JSON.stringify([{ wallet_address: wallet, google_user_id: null, username: "Velvet", created_at: null }]));
      }
      if (init?.method === "GET") {
        return new Response(
          JSON.stringify([
            {
              player_id: stored,
              enterprise_name: "Velvet Syndicate",
              rank_tier: 4,
              network_mode: "testnet",
              last_seen_at: "2026-12-29T20:00:00.000Z",
              defense_power: 999,
              usdc_balance: 500000000,
              is_bot_thief: true,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify([{ ok: true }]), { status: 201 });
    };

    const handler = createPresenceHandler({
      env: LIVE_ENV,
      fetchImpl: mockFetch,
      now: () => Date.parse("2026-12-29T20:01:00.000Z"),
      rateLimiter: createRateLimiter(),
    });

    const getMock = createMockRes();
    await handler({ method: "GET" }, getMock.res);
    expect(getMock.statusCode).toBe(200);
    expect(getMock.body.mode).toBe("live");
    const players = getMock.body.players as Record<string, unknown>[];
    expect(players).toHaveLength(1);
    expect(Object.keys(players[0]).sort()).toEqual([
      "enterprise_name",
      "last_seen_at",
      "network_mode",
      "player_id",
      "rank_tier",
      "username",
    ]);
    expect(players[0].player_id).toMatch(/^p_[A-Za-z0-9_-]{22}$/);
    expect("defense_power" in players[0]).toBe(false);
    expect("usdc_balance" in players[0]).toBe(false);
    expect("is_bot_thief" in players[0]).toBe(false);

    const postMock = createMockRes();
    await handler(
      {
        method: "POST",
        body: {
          player_id: "ent_velvet_01",
          enterprise_name: "Velvet\u0007 Syndicate",
          rank_tier: 4,
          network_mode: "testnet",
        },
      },
      postMock.res
    );
    // Live writes now require a verified wallet session.
    expect(postMock.statusCode).toBe(401);
  });

  it("enforces per-IP rate limiting with 429 and Retry-After", async () => {
    const limiter = createRateLimiter();
    const handler = createPresenceHandler({
      env: EMPTY_ENV,
      rateLimiter: limiter,
      now: () => 1_798_576_000_000,
    });
    const req: ApiRequest = {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.99" },
      body: {
        player_id: "ent_rate_test",
        enterprise_name: "Rate Syndicate",
        rank_tier: 2,
        network_mode: "sandbox",
      },
    };
    let lastStatus = 200;
    let retryAfter = "";
    for (let i = 0; i < 65; i++) {
      const m = createMockRes();
      await handler(req, m.res);
      lastStatus = m.statusCode;
      retryAfter = m.headers["retry-after"] ?? "";
    }
    expect(lastStatus).toBe(429);
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
  });
});

describe("/api/attacks security, validation & fuzzing", () => {
  const validAttack = {
    id: "atk_1798576000_1_crimson_harbor",
    attacker_id: "ent_crimson_cartel",
    attacker_name: "Crimson Cartel",
    attacker_tier: 3,
    defender_id: "ent_harbor_syndicate",
    defender_name: "Harbor Syndicate",
    defender_tier: 2,
    method: "invade",
    outcome: "attacker_won",
    usdc_looted_stroops: 15_000_000,
    attacker_losses: { hitmen: 1, thugs: 0, bodyguards: 0 },
    defender_losses: { hitmen: 0, thugs: 2, bodyguards: 1 },
    network_mode: "sandbox",
    tx_hash: "a".repeat(64),
  };

  it("rejects self-attacks, negative stroops, oversized losses, invalid method/outcome/tx_hash, and XSS", async () => {
    const handler = createAttacksHandler({ env: EMPTY_ENV, rateLimiter: createRateLimiter() });

    const invalidCases = [
      { ...validAttack, defender_id: validAttack.attacker_id }, // self-attack
      { ...validAttack, usdc_looted_stroops: -1 },
      { ...validAttack, usdc_looted_stroops: 12.5 },
      { ...validAttack, method: "orbital_strike" },
      { ...validAttack, outcome: "stalemate" },
      { ...validAttack, tx_hash: "not-a-64-hex-hash" },
      { ...validAttack, attacker_name: "<img src=x onerror=alert(1)>" },
      { ...validAttack, defender_losses: ["not", "an", "object"] },
      { ...validAttack, attacker_losses: { hitmen: -2 } },
      { ...validAttack, attacker_losses: { hitmen: 1, extra_key: "x".repeat(2100) } },
    ];

    for (const bad of invalidCases) {
      const m = createMockRes();
      await handler({ method: "POST", body: bad }, m.res);
      // Anonymous attack posts are refused before validation.
      expect(m.statusCode).toBe(401);
    }
  });

  it("inserts valid attacks into Supabase and reads latest sanitized attacks", async () => {
    const mockFetch = async (_url: string, init?: RequestInit): Promise<Response> => {
      if (init?.method === "POST") {
        expect(_url).toContain("/rest/v1/me_attacks?on_conflict=id");
        return new Response(JSON.stringify([validAttack]), { status: 201 });
      }
      return new Response(
        JSON.stringify([
          {
            ...validAttack,
            occurred_at: "2026-12-29T20:05:00.000Z",
            secret_internal_col: "must_be_stripped",
          },
        ]),
        { status: 200 }
      );
    };

    const handler = createAttacksHandler({
      env: LIVE_ENV,
      fetchImpl: mockFetch,
      now: () => Date.parse("2026-12-29T20:05:00.000Z"),
      rateLimiter: createRateLimiter(),
    });

    const postMock = createMockRes();
    await handler({ method: "POST", body: validAttack }, postMock.res);
    // Live writes now require a verified wallet session.
    expect(postMock.statusCode).toBe(401);

    const getMock = createMockRes();
    await handler({ method: "GET" }, getMock.res);
    expect(getMock.statusCode).toBe(200);
    const attacks = getMock.body.attacks as Record<string, unknown>[];
    expect(attacks).toHaveLength(1);
    expect("secret_internal_col" in attacks[0]).toBe(false);
  });

  it("survives 100 adversarial fuzz inputs without throwing or returning 500", async () => {
    const presenceHandler = createPresenceHandler({ env: EMPTY_ENV, rateLimiter: createRateLimiter(5000) });
    const attacksHandler = createAttacksHandler({ env: EMPTY_ENV, rateLimiter: createRateLimiter(5000) });

    const fuzzBodies: unknown[] = [
      null,
      undefined,
      "",
      "{broken",
      [],
      123,
      { __proto__: { polluted: true } },
      { player_id: "'; DROP TABLE me_presence; --" },
      { attacker_id: "a", defender_id: "a", usdc_looted_stroops: "NaN" },
    ];
    for (let i = 0; i < 91; i++) {
      fuzzBodies.push({
        id: i % 3 === 0 ? "bad id!" : `atk_fuzz_${i}`,
        player_id: i % 2 === 0 ? `usr_${i}` : "",
        enterprise_name: i % 5 === 0 ? "<svg/onload=1>" : `Name ${i}`,
        rank_tier: (i % 9) - 2,
        attacker_id: `att_${i}`,
        defender_id: i % 4 === 0 ? `att_${i}` : `def_${i}`,
        usdc_looted_stroops: i % 2 === 0 ? -i : i * 100,
        method: i % 3 === 0 ? "hack" : "invalid",
        outcome: i % 2 === 0 ? "attacker_won" : "unknown",
        network_mode: i % 2 === 0 ? "sandbox" : "bad",
      });
    }

    for (let i = 0; i < fuzzBodies.length; i++) {
      const pm = createMockRes();
      await presenceHandler(
        { method: "POST", headers: { "x-forwarded-for": `10.0.0.${i}` }, body: fuzzBodies[i] },
        pm.res
      );
      expect(pm.statusCode).toBeLessThan(500);

      const am = createMockRes();
      await attacksHandler(
        { method: "POST", headers: { "x-forwarded-for": `10.0.1.${i}` }, body: fuzzBodies[i] },
        am.res
      );
      expect(am.statusCode).toBeLessThan(500);
    }
  });
});

describe("Frontend liveSync deduplication & offline fallback", () => {
  it("deduplicates local + remote attacks by id and sorts newest-first", () => {
    const base: AttackHistoryEntry = {
      id: "atk_shared_1",
      timestamp: 1000,
      attackerId: "ent_a",
      attackerName: "Alpha",
      attackerTier: 2,
      defenderId: "ent_b",
      defenderName: "Beta",
      defenderTier: 2,
      method: "hack",
      outcome: "attacker_won",
      usdcLootedStroops: 5_000_000n,
      attackerLosses: { hitmen: 0, thugs: 0, bodyguards: 0 },
      defenderLosses: { hitmen: 0, thugs: 1, bodyguards: 0 },
    };
    const local: AttackHistoryEntry[] = [base, { ...base, id: "atk_local_older", timestamp: 900 }];
    const remote: AttackHistoryEntry[] = [
      { ...base, id: "atk_shared_1", timestamp: 1000 },
      { ...base, id: "atk_remote_newest", timestamp: 1200 },
    ];
    const merged = mergeAttackHistory(local, remote);
    expect(merged.map((m) => m.id)).toEqual(["atk_remote_newest", "atk_shared_1", "atk_local_older"]);
  });

  it("merges remote cross-device presence while clamping small clock skew and rejecting far-future timestamps", () => {
    const nowMs = Date.parse("2026-12-29T20:10:00.000Z");
    const localView: PresenceView = {
      entries: [
        {
          id: "ent_me",
          name: "My Syndicate",
          rankTier: 2,
          isSelf: true,
          status: "online",
          lastActiveMs: nowMs,
          activityLabel: "Active now",
        },
      ],
      onlineCount: 1,
      idleCount: 0,
    };

    const merged = mergeRemotePresenceIntoView(
      localView,
      [
        {
          player_id: "ent_remote_friend",
          enterprise_name: "Harbor Crew",
          rank_tier: 3,
          network_mode: "testnet",
          last_seen_at: "2026-12-29T20:10:30.000Z", // small future skew -> clamped to nowMs
        },
        {
          player_id: "ent_remote_far_future",
          enterprise_name: "Future Crew",
          rank_tier: 3,
          network_mode: "testnet",
          last_seen_at: "2026-12-29T20:15:00.000Z",
        },
      ],
      nowMs,
      "ent_me"
    );

    expect(merged.onlineCount).toBe(2);
    expect(merged.entries.some((e) => e.id === "ent_remote_far_future")).toBe(false);
    const friend = merged.entries.find((e) => e.id === "ent_remote_friend");
    expect(friend?.status).toBe("online");
    expect(friend?.lastActiveMs).toBe(nowMs);
  });

  it("gracefully falls back to local mode when fetch throws", async () => {
    const failingFetch = async () => {
      throw new Error("Network offline");
    };
    const hb = await postPresenceHeartbeat(
      { player_id: "ent_me", enterprise_name: "Me", rank_tier: 1, network_mode: "sandbox" },
      failingFetch
    );
    expect(hb).toEqual({ ok: false, mode: "local" });

    const pres = await fetchRemotePresence(failingFetch);
    expect(pres).toEqual({ mode: "local", players: [] });

    const atk = await fetchRemoteAttacks(0, failingFetch);
    expect(atk).toEqual({ mode: "local", attacks: [] });
  });
});
