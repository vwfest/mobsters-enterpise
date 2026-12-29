import React, { useState } from "react";
import {
  DEFAULT_HIRE_USDC_COST,
  formatUsdc,
  UNIT_SPECS,
  type UnitType,
} from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";
import { BodyguardArt, HitmanArt, ThugArt } from "./Icons";

interface CrewPanelProps {
  view: FogOfWarView;
  onHire: (unit: UnitType, qty: number) => void;
}

const QTY_PRESETS = [1, 5, 10] as const;

export const CrewPanel: React.FC<CrewPanelProps> = ({ view, onHire }) => {
  const [selectedQty, setSelectedQty] = useState<number>(5);
  const ent = view.myEnterprise;
  const roundEnded = view.now >= view.roundEnd;

  const renderArt = (unit: UnitType) => {
    if (unit === "hitman") return <HitmanArt size={58} />;
    if (unit === "thug") return <ThugArt size={58} />;
    return <BodyguardArt size={58} />;
  };

  const ownedCount = (unit: UnitType) =>
    unit === "hitman" ? ent.hitmen : unit === "thug" ? ent.thugs : ent.bodyguards;

  return (
    <div className="panel-grid">
      <section className="card gold-border span-12">
        <div className="card-header">
          <div>
            <h2 className="card-title">Hire Syndicate Crew</h2>
            <div className="card-sub">
              25 turns regenerate every 10 minutes (max 1,500 turns). Each unit costs {formatUsdc(DEFAULT_HIRE_USDC_COST)} USDC (3% city siphon · 97% bounty pool).
            </div>
          </div>
          <div className="preset-row" aria-label="Hire quantity presets">
            {QTY_PRESETS.map((q) => (
              <button
                key={q}
                type="button"
                className={`preset-btn ${selectedQty === q ? "selected" : ""}`}
                onClick={() => setSelectedQty(q)}
              >
                x{q}{q === 5 ? " ★" : ""}
              </button>
            ))}
          </div>
        </div>

        <div className="unit-grid">
          {(["hitman", "thug", "bodyguard"] as UnitType[]).map((unitId) => {
            const spec = UNIT_SPECS[unitId];
            const owned = ownedCount(unitId);
            const maxByTurns = Math.floor(ent.turns / spec.turnCost);
            const maxByCash = Number(ent.cash / DEFAULT_HIRE_USDC_COST);
            const maxAffordable = Math.max(0, Math.min(maxByTurns, maxByCash));
            const turnCost = spec.turnCost * selectedQty;
            const usdcCost = DEFAULT_HIRE_USDC_COST * BigInt(selectedQty);
            const canHireSelected =
              !roundEnded && !ent.settled && ent.turns >= turnCost && ent.cash >= usdcCost;

            return (
              <article key={unitId} className="unit-card">
                <div className="unit-top">
                  {renderArt(unitId)}
                  <div className="unit-meta">
                    <h3>{spec.label}</h3>
                    <p className="unit-role">{spec.role}</p>
                  </div>
                </div>

                <div className="unit-stats">
                  <span className="tag crimson">ATK {spec.attack}</span>
                  <span className="tag emerald">DEF {spec.defense}</span>
                  <span className="tag gold">{spec.turnCost} {spec.turnCost === 1 ? "Turn" : "Turns"}</span>
                  <span className="tag">Owned: {owned}</span>
                </div>

                <div className="card-sub">
                  Hiring x{selectedQty}: <strong>{turnCost} turns</strong> · <strong>{formatUsdc(usdcCost)}</strong>
                </div>

                <div style={{ display: "flex", gap: 8, marginTop: "auto" }}>
                  <button
                    type="button"
                    className="btn btn-gold"
                    style={{ flex: 1 }}
                    disabled={!canHireSelected}
                    onClick={() => onHire(unitId, selectedQty)}
                  >
                    Hire x{selectedQty}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={roundEnded || ent.settled || maxAffordable <= 0}
                    onClick={() => onHire(unitId, maxAffordable)}
                    title={`Hire maximum affordable (${maxAffordable})`}
                  >
                    Max ({maxAffordable})
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
