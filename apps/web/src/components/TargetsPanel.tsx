import { BoostName } from "./BoostName";
import React, { useEffect, useMemo, useState } from "react";
import { attackCooldownStatus, cooldownErrorMessage, formatRaidCountdown, type CooldownData } from "../engine/attackCooldown";
import {
  ATTACK_METHOD_SPECS,
  DEFAULT_MIN_SCOUT_FEE,
  formatDuration,
  formatUsdc,
  ONE_USDC,
  RANK_TIER_SPECS,
  type AttackMethod,
} from "../engine/constants";
import {
  computeAttackPower,
  computeScoutChanceBps,
  type FogOfWarView,
  type UnitForce,
} from "../engine/gameEngine";
import { AttackBadgeArt, ScoutEyeArt, ShieldArt } from "./Icons";
import { formatIntelTime } from "../engine/liveRivals";
import { PresenceDot } from "./LiveActivityPanel";
import { isRevengeActive, isScoutIntelExpired, revengeRemainingSecs } from "../engine/v2Rules";
import type { PresenceStatus } from "../engine/presence";

interface TargetsPanelProps {
  view: FogOfWarView;
  onScout: (targetId: string, feeUsdc: bigint) => void;
  onAttack: (targetId: string, method: AttackMethod, force: UnitForce) => void;
  presenceById?: Record<string, PresenceStatus>;
  revengeExpiryByTarget?: Record<string, number>;
  cooldownData?: CooldownData | null;
}

const SCOUT_PRESETS = [
  { price: "$0.50", fee: 5_000_000n, star: false },
  { price: "$2.00", fee: 2n * ONE_USDC, star: true },
  { price: "$5.00", fee: 5n * ONE_USDC, star: false },
];

export const TargetsPanel: React.FC<TargetsPanelProps> = ({ view, onScout, onAttack, presenceById, revengeExpiryByTarget, cooldownData }) => {
  const rivals = useMemo(
    () => view.directory.filter((d) => !d.isSelf),
    [view.directory]
  );
  const [selectedTargetId, setSelectedTargetId] = useState<string>(rivals[0]?.publicInfo.id ?? "");
  const [scoutFee, setScoutFee] = useState<bigint>(2n * ONE_USDC);
  const [method, setMethod] = useState<AttackMethod>("drive_by");
  const [, setCooldownTick] = useState(0);
  const hasCooldownData = Boolean(cooldownData && cooldownData.byTarget.size > 0);
  useEffect(() => {
    if (!hasCooldownData) return;
    const timer = window.setInterval(() => setCooldownTick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, [hasCooldownData]);

  const activeTarget =
    rivals.find((r) => r.publicInfo.id === selectedTargetId) ?? rivals[0] ?? null;

  const ent = view.myEnterprise;
  const roundEnded = view.now >= view.roundEnd;

  const recommendedForce: UnitForce = useMemo(() => {
    if (method === "drive_by") return { hitmen: 0, thugs: ent.thugs, bodyguards: 0 };
    if (method === "hack") return { hitmen: 0, thugs: 0, bodyguards: ent.bodyguards };
    return { hitmen: ent.hitmen, thugs: ent.thugs, bodyguards: ent.bodyguards };
  }, [method, ent.hitmen, ent.thugs, ent.bodyguards]);

  const previewAttackPower = computeAttackPower(recommendedForce);
  const totalCommitted =
    recommendedForce.hitmen + recommendedForce.thugs + recommendedForce.bodyguards;
  const targetTier = activeTarget ? activeTarget.publicInfo.rankTier : 1;
  const scoutChancePct = (computeScoutChanceBps(scoutFee, DEFAULT_MIN_SCOUT_FEE, targetTier) / 100).toFixed(0);
  const activeRevengeExpiry = activeTarget && revengeExpiryByTarget ? (revengeExpiryByTarget[activeTarget.publicInfo.id] ?? 0) : 0;
  const activeRevengeReady = isRevengeActive(activeRevengeExpiry, view.now);
  // Revenge bypasses the per-target cooldown in the contract.
  const cooldownNow = cooldownData ? (Date.now() + cooldownData.offsetMs) / 1000 : 0;
  const raidCooldown = cooldownData && activeTarget && !activeRevengeReady
    ? attackCooldownStatus(cooldownData.byTarget.get(activeTarget.publicInfo.id), cooldownNow)
    : null;
  const spec = ATTACK_METHOD_SPECS[method];
  const myRankSpec = RANK_TIER_SPECS[view.myRankTier];
  const activeTargetRank = activeTarget ? RANK_TIER_SPECS[activeTarget.publicInfo.rankTier] : null;

  return (
    <div className="panel-grid">
      {/* Rival Cards */}
      <section className="card gold-border span-5">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <ScoutEyeArt size={22} /> Rivals
            </h2>
            <div className="card-sub">
              Pick a syndicate to scout or raid. One quiet rival may be the disguised Bot Thief.
            </div>
          </div>
        </div>

        <div className="target-list">
          {rivals.map((entry) => {
            const isSelected = activeTarget?.publicInfo.id === entry.publicInfo.id;
            const shieldLeft = Math.max(0, entry.publicInfo.protectionUntil - view.now);
            return (
              <div
                key={entry.publicInfo.id}
                className={`target-row ${isSelected ? "selected" : ""}`}
                onClick={() => setSelectedTargetId(entry.publicInfo.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setSelectedTargetId(entry.publicInfo.id);
                }}
              >
                <div>
                  <div style={{ fontWeight: 800, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {presenceById?.[entry.publicInfo.id] && (
                      <PresenceDot status={presenceById[entry.publicInfo.id]} />
                    )}
                    <BoostName view={view} id={entry.publicInfo.id} name={entry.publicInfo.name} />
                    <span className={`rank-badge t${entry.publicInfo.rankTier}`}>
                      {RANK_TIER_SPECS[entry.publicInfo.rankTier].shortLabel}
                    </span>
                    {entry.rankStatus === "protected" ? (
                      <span className="tag crimson">Protected by Rank</span>
                    ) : entry.rankStatus === "punching_up" ? (
                      <span className="tag gold">Punching Up</span>
                    ) : (
                      <span className="tag emerald">In Range</span>
                    )}
                    {entry.protectionActive && (
                      <span className="tag emerald">
                        <ShieldArt size={12} /> {formatDuration(shieldLeft)}
                      </span>
                    )}
                    {view.finalShieldsDown && !entry.publicInfo.settled && (
                      <span className="tag crimson" data-testid="shields-down-tag">Shields down: final 24h</span>
                    )}
                  </div>
                  <div className="card-sub">
                    Record: {entry.publicInfo.wins}W / {entry.publicInfo.losses}L
                  </div>
                </div>

                {entry.intel ? (
                  isScoutIntelExpired(entry.intel.revealedAt, view.now) ? (
                    <div className="intel-pill hidden" data-testid="intel-expired-badge">
                      Intel expired (6h limit)
                    </div>
                  ) : (
                    <div className="intel-pill">
                      <span>Scouted · DEF {entry.intel.defensePower}</span>
                      <span>·</span>
                      <span>{formatUsdc(entry.intel.cash)}</span>
                      <span>·</span>
                      <span>{formatIntelTime(entry.intel.revealedAt)}</span>
                    </div>
                  )
                ) : (
                  <div className="intel-pill hidden">Hidden (Fog of War)</div>
                )}
                {revengeExpiryByTarget && isRevengeActive(revengeExpiryByTarget[entry.publicInfo.id] ?? 0, view.now) && (
                  <button
                    type="button"
                    className="btn btn-crimson"
                    style={{ marginTop: 6, fontSize: "0.76rem", padding: "4px 8px" }}
                    data-testid={`revenge-row-btn-${entry.publicInfo.id}`}
                    disabled={totalCommitted === 0}
                    title={totalCommitted === 0 ? `Hire ${spec.unitRule} first to launch Revenge` : "Launch 12-hour Revenge raid"}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedTargetId(entry.publicInfo.id);
                      onAttack(entry.publicInfo.id, method, recommendedForce);
                    }}
                  >
                    Revenge ({formatDuration(revengeRemainingSecs(revengeExpiryByTarget[entry.publicInfo.id] ?? 0, view.now))})
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Scout & Raid Command Deck */}
      <section className="card span-7">
        {activeTarget ? (
          <>
            <div className="card-header">
              <div>
                <h2 className="card-title">Target: <BoostName view={view} id={activeTarget.publicInfo.id} name={activeTarget.publicInfo.name} /></h2>
                <div className="card-sub">
                  {activeTarget.intel
                    ? `Scouted Intel: DEF ${activeTarget.intel.defensePower} · Vault ${formatUsdc(activeTarget.intel.cash)} · ${formatIntelTime(activeTarget.intel.revealedAt)}`
                    : "Vault & Defense are hidden. Send a scout first or raid blind."}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                {activeTargetRank && (
                  <span className={`rank-badge t${activeTargetRank.tier}`}>
                    {activeTargetRank.shortLabel}
                  </span>
                )}
                {activeTarget.rankStatus === "protected" ? (
                  <span className="tag crimson">Protected by Rank</span>
                ) : activeTarget.rankStatus === "punching_up" ? (
                  <span className="tag gold">Punching Up</span>
                ) : (
                  <span className="tag emerald">In Range</span>
                )}
                <span className={`tag ${activeTarget.intel ? "emerald" : ""}`}>
                  {activeTarget.intel ? "Scouted" : "Hidden"}
                </span>
              </div>
            </div>

            {/* 1. Scout Panel */}
            <div className="action-box">
              <div className="action-box-title">1. Send a Scout</div>
              <div className="card-sub" style={{ marginBottom: 10 }}>
                <strong>0 turns, keeps your shield.</strong> If caught, {activeTarget.publicInfo.name} gets your entire scout fee.
                {targetTier > 1 ? ` Tier ${targetTier} target lowers scout odds by ${(targetTier - 1) * 5}% (min 15%).` : ""}
              </div>

              <div className="preset-row" style={{ marginBottom: 10 }}>
                {SCOUT_PRESETS.map((p) => {
                  const pct = (computeScoutChanceBps(p.fee, DEFAULT_MIN_SCOUT_FEE, targetTier) / 100).toFixed(0);
                  const label = `${p.price} · ${pct}%${p.star ? " ★" : ""}`;
                  return (
                    <button
                      key={p.price}
                      type="button"
                      className={`preset-btn ${scoutFee === p.fee ? "selected" : ""}`}
                      onClick={() => setScoutFee(p.fee)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn btn-gold"
                style={{ width: "100%" }}
                disabled={roundEnded || ent.settled || ent.cash < scoutFee}
                onClick={() => onScout(activeTarget.publicInfo.id, scoutFee)}
              >
                Scout {activeTarget.publicInfo.name} · {formatUsdc(scoutFee)} ({scoutChancePct}% odds)
              </button>
            </div>

            {/* 2. Launch Raid Panel */}
            <div className="action-box raid-box">
              <div className="action-box-title">2. Launch a Raid</div>
              <div className="card-sub" style={{ marginBottom: 10 }}>
                Choose your risk level — every method previews exact payout and casualty rates before you commit.
              </div>

              <div className="raid-method-grid">
                {(["drive_by", "hack", "invade_hq"] as AttackMethod[]).map((m) => {
                  const s = ATTACK_METHOD_SPECS[m];
                  return (
                    <button
                      key={m}
                      type="button"
                      className={`raid-method-card ${method === m ? "selected" : ""}`}
                      onClick={() => setMethod(m)}
                    >
                      <div className="raid-method-head">
                        <AttackBadgeArt method={m} size={20} />
                        <strong>{s.label}{m === "drive_by" ? " ★" : ""}</strong>
                      </div>
                      <div className="raid-method-loot">Steals {s.lootPct.toString()}% USDC</div>
                      <div className="raid-method-rule">{s.unitRule}</div>
                      <div className="raid-method-loss">
                        You -{s.attackerLossPct}% · Def -{s.defenderLossPct}%
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="unit-stats" style={{ margin: "12px 0 10px" }}>
                <span className="tag crimson">Sending {totalCommitted} units · ATK {previewAttackPower}</span>
                <span className="tag gold">Winner Takes {spec.lootPct.toString()}%</span>
                <span className="tag">Your Loss: {spec.attackerLossPct}%</span>
                <span className="tag">Defender Loss: {spec.defenderLossPct}%</span>
              </div>

              {!activeTarget.canRaidByRank && activeTargetRank && (
                <div className="rank-protected-banner">
                  Protected by Syndicate Rank: Your Tier {myRankSpec.tier} ({myRankSpec.name}) crew cannot raid Tier {activeTargetRank.tier} ({activeTargetRank.name}) rivals more than 1 tier below you. Scouting remains open anytime.
                </div>
              )}

              {view.myProtectionActive && activeTarget.canRaidByRank && (
                <div className="shield-warning" data-testid="attack-shield-warning">
                  ⚠ Attacking ends your protection immediately (12h shield drops before combat resolves).
                </div>
              )}

              {raidCooldown && cooldownData && (
                <div className="card-sub" data-testid="attack-cooldown" style={{ marginBottom: 8, color: "var(--gold-bright, #f3d27a)" }}>
                  {cooldownErrorMessage(activeTarget.publicInfo.name, activeTarget.publicInfo.id, cooldownData, Date.now())}
                </div>
              )}
              <button
                type="button"
                className="btn btn-crimson"
                style={{ width: "100%" }}
                disabled={
                  Boolean(raidCooldown) ||
                  roundEnded ||
                  ent.settled ||
                  (!activeRevengeReady && (activeTarget.protectionActive || !activeTarget.canRaidByRank)) ||
                  totalCommitted === 0
                }
                onClick={() => {
                  if (
                    cooldownData && !activeRevengeReady &&
                    attackCooldownStatus(
                      cooldownData.byTarget.get(activeTarget.publicInfo.id),
                      (Date.now() + cooldownData.offsetMs) / 1000,
                    )
                  ) return;
                  onAttack(activeTarget.publicInfo.id, method, recommendedForce);
                }}
              >
                {raidCooldown
                  ? `Cooldown · ${formatRaidCountdown(raidCooldown.remainingSecs)}`
                  : activeRevengeReady
                  ? `Launch Revenge (${formatDuration(revengeRemainingSecs(activeRevengeExpiry, view.now))} left)`
                  : activeTarget.protectionActive
                  ? "Target Protected (12h Shield Active)"
                  : !activeTarget.canRaidByRank
                  ? "Protected by Rank (More Than 1 Tier Below You)"
                  : totalCommitted === 0
                  ? `Hire ${spec.unitRule} to Launch ${spec.label}`
                  : view.myProtectionActive
                  ? `Launch ${spec.label} · Attacking ends your protection`
                  : `Launch ${spec.label} (${totalCommitted} units · ATK ${previewAttackPower})`}
              </button>
            </div>
          </>
        ) : (
          <div className="card-sub">No rival syndicates found.</div>
        )}
      </section>
    </div>
  );
};
