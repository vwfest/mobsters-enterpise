import React from "react";
import type { GameplayPageKey, PageKey } from "../engine/router";

interface MobileDockProps {
  activePage: PageKey;
  onSelect: (page: GameplayPageKey) => void;
}

const ITEMS: Array<{ id: GameplayPageKey; label: string; icon: string }> = [
  { id: "hq", label: "HQ", icon: "🏛" },
  { id: "crew", label: "Crew", icon: "🎯" },
  { id: "rivals", label: "Rivals", icon: "👁" },
  { id: "bounties", label: "Bounties", icon: "💰" },
  { id: "live", label: "Live", icon: "📡" },
  { id: "guide", label: "Guide", icon: "📖" },
];

export const MobileDock: React.FC<MobileDockProps> = ({ activePage, onSelect }) => (
  <nav className="mobile-dock" aria-label="Mobile Navigation">
    {ITEMS.map((item) => (
      <button
        key={item.id}
        type="button"
        className={`dock-btn ${activePage === item.id ? "active" : ""}`}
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
