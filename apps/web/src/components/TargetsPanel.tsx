import React, { useMemo, useState } from "react";
import {
  ATTACK_METHOD_SPECS,
  formatDuration,
  formatUsdc,
  ONE_USDC,
  type AttackMethod,
} from "../engine/constants";
import {
  computeAttackPower,
  computeScoutChanceBps,
  type FogOfWarView,
  type UnitForce,
} from "../engine/gameEngine";
import { AttackBadgeArt, ScoutEyeArt, ShieldArt } from "./Icons";

interface TargetsPanelProps {
  view: FogOfWarView;
  onScout: (targetId: string, feeUsdc: bigint) => void;
  onAttack: (targetId: string, method: AttackMethod, force: UnitForce) => void;
}

const SCOUT_PRESETS = [
  { label: "$0.50 (35%)", fee: 5_000_000n },
  { label: "$2.00 (52%) ★", fee: 2n * ONE_USDC },
  { label: "$5.00 (85% Max)", fee: 5n * ONE_USDC },
];

export const TargetsPanel: React.FC<TargetsPanelProps> = ({ view, onScout, onAttack }) => {
  const rivals = useMemo(
    () => view.directory.filter((d) => !d.isSelf),
    [view.directory]
  );
  const [selectedTargetId, setSelectedTargetId] = useState<string>(rivals[0]?.publicInfo.id ?? "");
  const [scoutFee, setScoutFee] = useState<bigint>(2n * ONE_USDC);
  const [method, setMethod] = useState<AttackMethod>("drive_by");

  const activeTarget =
    rivals.find((r) => r.publicInfo.id === selectedTargetId) ?? rivals[0] ?? null;

  const ent = view.myEnterprise;
  const roundEnded = view.now >= view.roundEnd;

  // Auto-compose valid force based on selected attack method
  const recommendedForce: UnitForce = useMemo(() => {
    if (method === "drive_by") return { hitmen: 0, thugs: ent.thugs, bodyguards: 0 };
    if (method === "hack") return { hitmen: 0, thugs: 0, bodyguards: ent.bodyguards };
    return { hitmen: ent.hitmen, thugs: ent.thugs, bodyguards: ent.bodyguards };
  }, [method, ent.hitmen, ent.thugs, ent.bodyguards]);

  const previewAttackPower = computeAttackPower(recommendedForce);
  const totalCommitted =
    recommendedForce.hitmen + recommendedForce.thugs + recommendedForce.bodyguards;
  const scoutChancePct = (computeScoutChanceBps(scoutFee) / 100).toFixed(1);
  const spec = ATTACK_METHOD_SPECS[method];

  return (
    <div className="panel-grid">
      {/* Syndicate Fog-of-War Directory */}
      <section className="card gold-border span-6">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <ScoutEyeArt size={24} /> Rival Syndicates (Fog of War)
            </h2>
            <div className="card-sub">
              Defense power &amp; exact USDC stay hidden until revealed by a successful scout or winning attack.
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
                  <div style={{ fontWeight: 800, display: "flex", alignItems: "center", gap: 8 }}>
                    <span>{entry.publicInfo.name}</span>
                    {entry.protectionActive && (
                      <span className="tag emerald">
                        <ShieldArt size={12} /> {formatDuration(shieldLeft)}
                      </span>
                    )}
                  </div>
                  <div className="card-sub">
                    Record: {entry.publicInfo.wins}W / {entry.publicInfo.losses}L
                  </div>
                </div>

                {entry.intel ? (
                  <div className="intel-pill">
                    <span>DEF {entry.intel.defensePower}</span>
                    <span>·</span>
                    <span>{formatUsdc(entry.intel.cash)}</span>
                  </div>
                ) : (
                  <div className="intel-pill hidden">DEF ??? · USDC ???</div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Scout & Raid Command Deck */}
      <section className="card span-6">
        {activeTarget ? (
          <>
            <div className="card-header">
              <div>
                <h2 className="card-title">Target: {activeTarget.publicInfo.name}</h2>
                <div className="card-sub">
                  {activeTarget.intel
                    ? `Last intel (${activeTarget.intel.source}): DEF ${activeTarget.intel.defensePower} · Vault ${formatUsdc(activeTarget.intel.cash)}`
                    : "No intel yet — send a scout before committing your crew."}
                </div>
              </div>
            </div>

            {/* Scout Section */}
            <div
              style={{
                padding: 14,
                borderRadius: "var(--radius-md)",
                background: "rgba(255,255,255,0.03)",
                border: "1px solid var(--border-subtle)",
                marginBottom: 14,
              }}
            >
              <div style={{ fontWeight: 800, fontSize: "0.88rem", marginBottom: 6 }}>
                1. Scout Infiltration (0 Turns · Keeps Shield)
              </div>
              <div className="card-sub" style={{ marginBottom: 10 }}>
                Success chance scales linearly from 35% ($0.50) to 85% ($5.00+). On failure, scout is killed and 100% of fee transfers to {activeTarget.publicInfo.name}.
              </div>

              <div className="preset-row" style={{ marginBottom: 10 }}>
                {SCOUT_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className={`preset-btn ${scoutFee === p.fee ? "selected" : ""}`}
                    onClick={() => setScoutFee(p.fee)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="btn btn-gold"
                style={{ width: "100%" }}
                disabled={roundEnded || ent.settled || ent.cash < scoutFee}
                onClick={() => onScout(activeTarget.publicInfo.id, scoutFee)}
              >
                Dispatch Scout · {formatUsdc(scoutFee)} ({scoutChancePct}% chance)
              </button>
            </div>

            {/* Attack Section */}
            <div
              style={{
                padding: 14,
                borderRadius: "var(--radius-md)",
                background: "rgba(224, 60, 82, 0.06)",
                border: "1px solid rgba(224, 60, 82, 0.25)",
              }}
            >
              <div style={{ fontWeight: 800, fontSize: "0.88rem", marginBottom: 8 }}>
                2. Launch Raid ({spec.riskTag} · {spec.unitRule})
              </div>

              <div className="preset-row" style={{ marginBottom: 10 }}>
                {(["drive_by", "hack", "invade_hq"] as AttackMethod[]).map((m) => {
                  const s = ATTACK_METHOD_SPECS[m];
                  return (
                    <button
                      key={m}
                      type="button"
                      className={`preset-btn ${method === m ? "selected" : ""}`}
                      onClick={() => setMethod(m)}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      <AttackBadgeArt method={m} size={18} />
                      <span>{s.label} ({s.badge}){m === "drive_by" ? " ★" : ""}</span>
                    </button>
                  );
                })}
              </div>

              <div className="unit-stats" style={{ marginBottom: 10 }}>
                <span className="tag crimson">Your ATK: {previewAttackPower}</span>
                <span className="tag gold">Loot: {spec.lootPct.toString()}% Cash</span>
                <span className="tag">Your Loss: {spec.attackerLossPct}%</span>
                <span className="tag">Def Loss: {spec.defenderLossPct}%</span>
              </div>

              {view.myProtectionActive && (
                <div className="card-sub" style={{ color: "#ff9aa7", marginBottom: 8 }}>
                  Warning: Launching an attack will immediately forfeit your 24-hour protection.
                </div>
              )}

              <button
                type="button"
                className="btn btn-crimson"
                style={{ width: "100%" }}
                disabled={
                  roundEnded ||
                  ent.settled ||
                  activeTarget.protectionActive ||
                  totalCommitted === 0
                }
                onClick={() => onAttack(activeTarget.publicInfo.id, method, recommendedForce)}
              >
                {activeTarget.protectionActive
                  ? "Target Under 24h Protection"
                  : totalCommitted === 0
                  ? `Need ${spec.unitRule} to Launch`
                  : `Execute ${spec.label} (${totalCommitted} units · ATK ${previewAttackPower})`}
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
