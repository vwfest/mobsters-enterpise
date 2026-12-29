import React, { useState } from "react";
import { formatUsdc, ONE_USDC } from "../engine/constants";
import type { Enterprise } from "../engine/gameEngine";

interface ProfileModalProps {
  open: boolean;
  profiles: Enterprise[];
  activeProfileId: string;
  onClose: () => void;
  onSwitch: (id: string) => void;
  onCreate: (name: string, depositUsdc: bigint) => void;
  onDelete: (id: string) => void;
  onResetWorld: () => void;
}

const DEPOSIT_PRESETS = [
  { label: "$50", amount: 50n * ONE_USDC },
  { label: "$100 ★", amount: 100n * ONE_USDC },
  { label: "$250", amount: 250n * ONE_USDC },
];

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  profiles,
  activeProfileId,
  onClose,
  onSwitch,
  onCreate,
  onDelete,
  onResetWorld,
}) => {
  const [name, setName] = useState("");
  const [deposit, setDeposit] = useState<bigint>(100n * ONE_USDC);

  if (!open) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onCreate(name, deposit);
    setName("");
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Manage Profiles">
      <div className="modal-sheet">
        <div className="card-header">
          <div>
            <h2 className="card-title">Syndicate Profiles</h2>
            <div className="card-sub">
              Strict Fog-of-War isolation: switching profiles never leaks another syndicate&apos;s scouted intel or hidden vault.
            </div>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="target-list" style={{ marginBottom: 18 }}>
          {profiles.map((p) => {
            const isActive = p.id === activeProfileId;
            return (
              <div key={p.id} className={`target-row ${isActive ? "selected" : ""}`}>
                <div>
                  <div style={{ fontWeight: 800, display: "flex", alignItems: "center", gap: 8 }}>
                    <span>{p.name}</span>
                    {isActive && <span className="tag gold">Active</span>}
                  </div>
                  <div className="card-sub">
                    Vault {formatUsdc(p.cash)} · {p.turns} turns · {p.wins}W / {p.losses}L
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {!isActive && (
                    <button
                      type="button"
                      className="btn btn-gold"
                      style={{ padding: "7px 12px", fontSize: "0.78rem" }}
                      onClick={() => {
                        onSwitch(p.id);
                        onClose();
                      }}
                    >
                      Switch
                    </button>
                  )}
                  {profiles.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: "7px 10px", fontSize: "0.78rem", color: "#ff7788" }}
                      onClick={() => onDelete(p.id)}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontWeight: 800, fontSize: "0.88rem" }}>Create New Profile</div>
          <input
            type="text"
            className="input-field"
            placeholder="Syndicate name (e.g. Obsidian Outfit)"
            maxLength={32}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <div className="preset-row">
              {DEPOSIT_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={`preset-btn ${deposit === p.amount ? "selected" : ""}`}
                  onClick={() => setDeposit(p.amount)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button type="submit" className="btn btn-emerald">
              + Create &amp; Deposit
            </button>
          </div>
        </form>

        <div
          style={{
            marginTop: 18,
            paddingTop: 14,
            borderTop: "1px solid var(--border-subtle)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span className="card-sub">Need a fresh 72h round?</span>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ fontSize: "0.78rem" }}
            onClick={() => {
              onResetWorld();
              onClose();
            }}
          >
            Reset Sandbox Round
          </button>
        </div>
      </div>
    </div>
  );
};
