import { BoostName } from "./BoostName";
import { RaidBreakdownCard } from "./RaidBreakdownCard";
import React, { useMemo, useState } from "react";
import { formatUsdc, RANK_TIER_SPECS, type RankTier } from "../engine/constants";
import type { FogOfWarView, UnitForce } from "../engine/gameEngine";
import {
  filterAttackHistory,
  HISTORY_METHOD_LABELS,
  viewerResult,
  type AttackFilter,
  type AttackHistoryEntry,
} from "../engine/attackHistory";
import {
  PRESENCE_STATUS_LABELS,
  type PresenceStatus,
  type PresenceView,
} from "../engine/presence";
import type { SyncStatus } from "../engine/liveSync";
import { formatPastAttackTime } from "../engine/attackCooldown";

export const PresenceDot: React.FC<{ status: PresenceStatus; label?: boolean }> = ({
  status,
  label = false,
}) => (
  <span
    className={`presence-dot ${status}`}
    role="img"
    aria-label={PRESENCE_STATUS_LABELS[status]}
    title={label ? undefined : PRESENCE_STATUS_LABELS[status]}
  />
);

function formatCasualties(f: UnitForce): string {
  const parts: string[] = [];
  if (f.hitmen > 0) parts.push(`${f.hitmen} Hitm${f.hitmen === 1 ? "an" : "en"}`);
  if (f.thugs > 0) parts.push(`${f.thugs} Thug${f.thugs === 1 ? "" : "s"}`);
  if (f.bodyguards > 0) parts.push(`${f.bodyguards} Bodyguard${f.bodyguards === 1 ? "" : "s"}`);
  return parts.length ? parts.join(", ") : "None";
}

function formatWhen(ts: number, wallClockOffset: number): string {
  const realMs = (ts - wallClockOffset) * 1000;
  const d = new Date(realMs);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const FILTERS: Array<{ id: AttackFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "mine", label: "My Syndicate" },
  { id: "wins", label: "Wins" },
  { id: "losses", label: "Losses" },
];

interface LiveActivityPanelProps {
  view: FogOfWarView;
  history: AttackHistoryEntry[];
  presence: PresenceView;
  syncStatus?: SyncStatus;
  revengeExpiryByTarget?: Record<string, number>;
  onRevenge?: (targetId: string) => void;
  /** Corrected current time for live on-chain history. */
  relativeNow?: number;
}

export const LiveActivityPanel: React.FC<LiveActivityPanelProps> = ({
  view,
  history,
  presence,
  syncStatus = "local",
  revengeExpiryByTarget,
  onRevenge,
  relativeNow,
}) => {
  const [filter, setFilter] = useState<AttackFilter>("all");
  const me = view.myEnterprise.id;
  const rows = useMemo(() => filterAttackHistory(history, filter, me), [history, filter, me]);

  return (
    <div className="panel-grid live-activity">
      <section className="card gold-border span-5" aria-labelledby="who-online-title">
        <div className="card-header">
          <div>
            <h2 className="card-title" id="who-online-title">
              <span className="presence-dot online" aria-hidden="true" /> Who&apos;s Online
            </h2>
            <div className="card-sub">
              Active syndicates right now. Vaults and defenses stay hidden under Fog of War.
            </div>
          </div>
          <div className="live-header-chips">
            <span
              className={`sync-badge ${syncStatus}`}
              data-testid="sync-status-badge"
              title={
                syncStatus === "live"
                  ? "Synced across devices via Supabase backend"
                  : "Running in local browser sandbox mode"
              }
            >
              <span className="sync-dot" aria-hidden="true" />
              {syncStatus === "live" ? "Live Sync" : "Local Sandbox"}
            </span>
            <span className="online-count-chip" data-testid="online-count">
              {presence.entries.filter((p) => p.status === "online").length} Online · {presence.entries.filter((p) => p.status === "idle").length} Idle
            </span>
          </div>
        </div>

        <ul className="presence-list" data-testid="presence-list">
          {presence.entries.map((p) => (
            <li key={p.id} className={`presence-row ${p.isSelf ? "self" : ""}`} data-status={p.status}>
              <PresenceDot status={p.status} />
              <div className="presence-main">
                <div className="presence-name">
                  <span><BoostName view={view} id={p.id} name={p.name} /></span>
                  <span className={`rank-badge t${p.rankTier}`}>
                    {RANK_TIER_SPECS[p.rankTier as RankTier].shortLabel}
                  </span>
                  {p.isSelf && <span className="tag gold">You</span>}
                </div>
                <div className="card-sub">{p.activityLabel}</div>
              </div>
              <span className={`presence-status ${p.status}`}>{PRESENCE_STATUS_LABELS[p.status]}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card span-7" aria-labelledby="past-attacks-title">
        <div className="card-header">
          <div>
            <h2 className="card-title" id="past-attacks-title">⚔ Past Attacks</h2>
            <div className="card-sub">Latest raids across the city, newest first. Wins and losses are from your syndicate&apos;s side.</div>
          </div>
        </div>

        <div className="filter-pills" role="tablist" aria-label="Past Attacks filters">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className={`filter-pill ${filter === f.id ? "active" : ""}`}
              data-filter={f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="battle-log" data-testid="battle-log">
          {rows.length === 0 && (
            <div className="card-sub battle-empty">No attacks recorded for this filter yet.</div>
          )}
          {rows.map((e) => {
            const mine = viewerResult(e, me);
            const won = e.outcome === "attacker_won";
            return (
              <article
                key={e.id}
                className={`battle-row ${won ? "won" : "held"}`}
                data-outcome={e.outcome}
                data-method={e.method}
                data-mine={mine}
              >
                <div className="battle-top">
                  <div className="battle-sides">
                    <span className="battle-side">
                      <span className={e.attackerId === me ? "battle-me" : ""}><BoostName view={view} id={e.attackerId} name={e.attackerName} /></span>
                      {!e.attackerTierUnknown && (<span className={`rank-badge t${e.attackerTier}`}>T{e.attackerTier}</span>)}
                    </span>
                    <span className="battle-vs" aria-label="attacked">⚔</span>
                    <span className="battle-side">
                      <span className={e.defenderId === me ? "battle-me" : ""}><BoostName view={view} id={e.defenderId} name={e.defenderName} /></span>
                      {!e.defenderTierUnknown && (<span className={`rank-badge t${e.defenderTier}`}>T{e.defenderTier}</span>)}
                    </span>
                  </div>
                  <span className={`battle-outcome ${won ? "won" : "held"}`}>
                    {won ? "Attacker Won" : "Defender Held"}
                  </span>
                </div>
                <div className="battle-meta">
                  <span className="tag">{HISTORY_METHOD_LABELS[e.method]}</span>
                  <span className={e.usdcLootedStroops > 0n ? "battle-loot" : ""}>
                    Loot: {formatUsdc(e.usdcLootedStroops)}
                  </span>
                  {mine !== "other" && (
                    <span className={`tag ${mine === "won" ? "emerald" : "crimson"}`}>
                      You {mine === "won" ? "Won" : "Lost"}
                    </span>
                  )}
                  <span className="battle-time">
                    {relativeNow !== undefined
                      ? formatPastAttackTime(formatWhen(e.timestamp, view.wallClockOffset), relativeNow, e.timestamp)
                      : formatWhen(e.timestamp, view.wallClockOffset)}
                  </span>
                </div>
                <div className="battle-losses">
                  <span>Attacker losses: {e.attackerLossesUnknown ? "Unavailable" : formatCasualties(e.attackerLosses)}</span>
                  <span>Defender losses: {e.defenderLossesUnknown ? "Unavailable" : formatCasualties(e.defenderLosses)}</span>
                </div>
                {mine !== "other" && (
                  <RaidBreakdownCard
                    opponentName={e.attackerId === me ? e.defenderName : e.attackerName}
                    raid={{
                      viewerRole: e.attackerId === me ? "attacker" : "defender",
                      attackerWon: won,
                      cashStolenStroops: e.usdcLootedStroops,
                      attackerLossesUnknown: e.attackerLossesUnknown,
                      defenderLossesUnknown: e.defenderLossesUnknown,
                      attackerLosses: e.attackerLosses,
                      defenderLosses: e.defenderLosses,
                      attackerScoreDelta: e.attackerPointsDelta ?? 0n,
                      defenderScoreDelta: e.defenderPointsDelta ?? 0n,
                      revengeUsed: e.revengeUsed,
                      revengeGrantedUntil:
                        e.defenderId === me
                          ? revengeExpiryByTarget
                            ? (revengeExpiryByTarget[e.attackerId] ?? 0)
                            : (e.revengeGrantedUntil ?? 0)
                          : 0,
                      nowSec: view.now,
                    }}
                    onRevenge={
                      e.defenderId === me && onRevenge && (revengeExpiryByTarget?.[e.attackerId] ?? 0) > view.now
                        ? () => onRevenge(e.attackerId)
                        : undefined
                    }
                  />
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
