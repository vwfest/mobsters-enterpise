import React from "react";
import { formatCooldown, type FogOfWarView } from "../engine/gameEngine";
import { hideAddresses } from "../engine/account";

interface BoostNameProps {
  view: FogOfWarView;
  id: string;
  name: string;
  /** Show the remaining boost time as a tooltip (used for the player's own name). */
  showTimer?: boolean;
}

/**
 * Renders a syndicate name with a public glow while a 5-minute bounty boost is active:
 * gold/red for Attack, green/blue for Defense, both when both are active.
 * Boost expiry is public (contract PublicEnterprise), and the glow clears once view.now passes it.
 */
export const BoostName: React.FC<BoostNameProps> = ({ view, id, name, showTimer }) => {
  const pub = view.directory.find((d) => d.publicInfo.id === id)?.publicInfo;
  const self = id === view.myEnterprise.id ? view.myEnterprise : null;
  const atkUntil = self ? self.attackBoostUntil ?? 0 : pub?.attackBoostUntil ?? 0;
  const defUntil = self ? self.defenseBoostUntil ?? 0 : pub?.defenseBoostUntil ?? 0;
  const atk = Math.max(0, atkUntil - view.now);
  const def = Math.max(0, defUntil - view.now);
  const cls = atk > 0 && def > 0 ? "boost-glow both" : atk > 0 ? "boost-glow atk" : def > 0 ? "boost-glow def" : "";
  const parts: string[] = [];
  if (atk > 0) parts.push("Attack boost " + formatCooldown(atk));
  if (def > 0) parts.push("Defense boost " + formatCooldown(def));
  name = hideAddresses(name);
  const tip = showTimer && parts.length > 0 ? parts.join(" · ") : undefined;
  if (!cls) return <>{name}</>;
  return (
    <span className={cls || undefined} title={tip} data-boost={cls ? cls.replace("boost-glow ", "") : undefined}>
      {name}
    </span>
  );
};
