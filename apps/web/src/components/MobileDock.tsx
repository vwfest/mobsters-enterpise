import React from "react";

export type TabKey = "hq" | "crew" | "targets" | "bounties" | "chain";

interface MobileDockProps {
  activeTab: TabKey;
  onSelect: (tab: TabKey) => void;
}

const ITEMS: Array<{ id: TabKey; label: string; icon: string }> = [
  { id: "hq", label: "HQ", icon: "🏛" },
  { id: "crew", label: "Crew", icon: "🎯" },
  { id: "targets", label: "Targets", icon: "👁" },
  { id: "bounties", label: "Bounties", icon: "💰" },
  { id: "chain", label: "Chain", icon: "⛓" },
];

export const MobileDock: React.FC<MobileDockProps> = ({ activeTab, onSelect }) => (
  <nav className="mobile-dock" aria-label="Mobile Navigation">
    {ITEMS.map((item) => (
      <button
        key={item.id}
        type="button"
        className={`dock-btn ${activeTab === item.id ? "active" : ""}`}
        onClick={() => onSelect(item.id)}
      >
        <span aria-hidden="true" style={{ fontSize: "1rem", lineHeight: 1 }}>
          {item.icon}
        </span>
        <span>{item.label}</span>
      </button>
    ))}
  </nav>
);
