import React, { useEffect, useState } from "react";
import { formatUsdc } from "../engine/constants";
import {
  TIER_JACKPOT_WEIGHTS,
  formatStrategyScore,
  safeBigInt,
  sanitizeSyndicateName,
  type LeaderboardPayload,
} from "../engine/v2Rules";

export interface TierLeaderboardCardProps {
  mode: "public" | "player";
  initialData?: LeaderboardPayload | null;
  roundEnded?: boolean;
  canClaimJackpot?: boolean;
  claimBusy?: boolean;
  onClaimJackpot?: () => void;
}

export const TierLeaderboardCard: React.FC<TierLeaderboardCardProps> = ({
  mode,
  initialData = null,
  roundEnded = false,
  canClaimJackpot = false,
  claimBusy = false,
  onClaimJackpot,
}) => {
  const [data, setData] = useState<LeaderboardPayload | null>(initialData);
  const [loading, setLoading] = useState<boolean>(initialData === null);

  useEffect(() => {
    if (initialData !== null) {
      setData(initialData);
      setLoading(false);
      return;
    }
    let cancelled = false;
    if (typeof fetch !== "function") {
      setLoading(false);
      return;
    }
    fetch("/api/leaderboard", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: LeaderboardPayload | null) => {
        if (!cancelled && json && Array.isArray(json.tiers)) {
          setData(json);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialData]);

  const poolStroops = data ? safeBigInt(data.jackpotPoolStroops) : 0n;
  const rawTiers = data?.tiers ?? TIER_JACKPOT_WEIGHTS.map((w) => ({
    ...w,
    estimatedPrizeStroops: "0",
    leaders: [],
  }));
  const tiers = rawTiers.map((t) => {
    const spec = TIER_JACKPOT_WEIGHTS.find((w) => w.tier === t.tier);
    return {
      ...t,
      label: typeof t.label === "string" && t.label.trim().length > 0 ? t.label : (spec?.label ?? `Tier ${t.tier}`),
      weightPct: typeof t.weightPct === "number" && Number.isFinite(t.weightPct) ? t.weightPct : (spec?.weightPct ?? Math.round((t.weightBps ?? 0) / 100)),
    };
  });
  const hasAnyLeader = tiers.some((t) => t.leaders.length > 0);

  return (
    <section
      className="card gold-border"
      data-testid={mode === "public" ? "public-tier-leaderboard" : "player-tier-leaderboard"}
      aria-label="Live Tier Jackpot Leaderboard"
      style={{ marginTop: 14, minHeight: 280 }}
    >
      <div className="card-header" style={{ flexWrap: "wrap", gap: 8 }}>
        <div>
          <h2 className="card-title" style={{ fontSize: "1.05rem" }}>
            Live Tier Leaderboard &amp; Jackpot
          </h2>
          <div className="card-sub">
            90% of the round pool splits across 5 peak-power tiers by Strategy Score (10% dev fee).
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="tag gold" data-testid="jackpot-pool-total">
            Pool: {formatUsdc(poolStroops)}
          </span>
          {mode === "player" && roundEnded && canClaimJackpot && onClaimJackpot && (
            <button
              type="button"
              className="btn btn-gold"
              disabled={claimBusy}
              onClick={onClaimJackpot}
              data-testid="claim-jackpot-btn"
            >
              {claimBusy ? "Claiming…" : "Claim Jackpot"}
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="card-sub" data-testid="leaderboard-loading" style={{ padding: "10px 0", minHeight: 190 }}>
          Loading live tier standings…
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: 10,
            marginTop: 8,
          }}
        >
          {tiers.map((tier) => (
            <div
              key={tier.tier}
              data-testid={`tier-leaderboard-row-${tier.tier}`}
              style={{
                border: "1px solid rgba(255,255,255,0.1)",
                borderRadius: 10,
                padding: "10px 12px",
                background: "rgba(255,255,255,0.02)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <strong style={{ fontSize: "0.88rem" }}>{tier.label}</strong>
                <span className="tag gold" style={{ fontSize: "0.74rem" }}>
                  {tier.weightPct}% · {formatUsdc(safeBigInt(tier.estimatedPrizeStroops))}
                </span>
              </div>
              {tier.leaders.length === 0 ? (
                <div className="card-sub" style={{ marginTop: 6, fontSize: "0.78rem" }}>
                  No qualifying scores yet
                </div>
              ) : (
                <ol style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: "0.82rem" }}>
                  {tier.leaders.slice(0, 3).map((leader, i) => (
                    <li
                      key={`${tier.tier}-${i}-${leader.name}`}
                      style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 2 }}
                    >
                      <span>{sanitizeSyndicateName(leader.name)}</span>
                      <span style={{ opacity: 0.85 }}>{formatStrategyScore(leader.strategyScore)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ))}
        </div>
      )}

      {!loading && !hasAnyLeader && (
        <div className="card-sub" data-testid="leaderboard-empty" style={{ marginTop: 8, fontSize: "0.78rem" }}>
          Top Strategy Score in each tier wins its jackpot share at round end. Empty tiers roll forward.
        </div>
      )}
    </section>
  );
};
