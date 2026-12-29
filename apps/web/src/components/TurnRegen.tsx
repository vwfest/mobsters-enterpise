import React from "react";
import { MAX_TURNS, TURNS_PER_CYCLE } from "../engine/constants";
import { computeTurnCountdown, type FogOfWarView } from "../engine/gameEngine";

const pad = (n: number) => String(n).padStart(2, "0");

export function formatCycleCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}

export function formatMaxDuration(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return formatCycleCountdown(s);
}

function describeTurns(view: FogOfWarView) {
  const ent = view.myEnterprise;
  const c = computeTurnCountdown(ent, view.now, view.roundEnd);
  const offset = view.wallClockOffset;
  const maxDate = new Date((c.maxOutTimestamp - offset) * 1000);
  const nowDate = new Date((view.now - offset) * 1000);
  let clock = maxDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const fullDate = maxDate.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const otherDay = maxDate.toDateString() !== nowDate.toDateString();
  if (otherDay) {
    clock += ` ${maxDate.toLocaleDateString([], { weekday: "short" })}`;
  }
  const cap = MAX_TURNS.toLocaleString();
  const nextGain = Math.min(TURNS_PER_CYCLE + ent.pendingBonusTurns, Math.max(0, MAX_TURNS - ent.turns));
  const reachesCap = c.maxOutTimestamp <= view.roundEnd;
  const nextBeforeEnd = view.now + c.secsToNextCycle <= view.roundEnd;

  let title: string;
  if (c.isMaxed) title = `Turns are maxed out at ${cap}.`;
  else if (c.roundEnded) title = "The round has ended. Turns no longer regenerate.";
  else if (!nextBeforeEnd) title = "The round ends before your next turn regeneration.";
  else if (!reachesCap) {
    title = `Next +${nextGain} turns in ${formatCycleCountdown(c.secsToNextCycle)}. The round ends before your turns reach ${cap}.`;
  } else {
    title = `Next +${nextGain} turns in ${formatCycleCountdown(c.secsToNextCycle)}. Turns reach ${cap} in ${formatMaxDuration(c.secsToMaxTurns)} (${fullDate}).`;
  }
  return { c, clock, cap, nextGain, reachesCap, nextBeforeEnd, title, otherDay };
}

export const HudTurns: React.FC<{ view: FogOfWarView }> = ({ view }) => {
  const { c, clock, cap, reachesCap, nextBeforeEnd, title } = describeTurns(view);
  return (
    <div className="hud-pill gold hud-turns-pill" title={title}>
      <span className="hud-turns-count">
        ⚡ {view.myEnterprise.turns.toLocaleString()}/{cap}
      </span>
      {c.isMaxed ? (
        <span className="turn-maxed">MAXED</span>
      ) : c.roundEnded ? (
        <span className="hud-turn-ended">Round ended</span>
      ) : !nextBeforeEnd ? (
        <span className="hud-turn-ended">Round ending</span>
      ) : (
        <span className="hud-turn-details">
          <span className="turn-countdown" role="timer" aria-live="off">
            {formatCycleCountdown(c.secsToNextCycle)}
          </span>
          <span className="hud-turn-max" title={reachesCap ? `Maxed out at ${clock}` : undefined}>
            {reachesCap ? `Max ${formatMaxDuration(c.secsToMaxTurns)}` : "Round ends first"}
          </span>
        </span>
      )}
    </div>
  );
};

export const HqTurnRegen: React.FC<{ view: FogOfWarView }> = ({ view }) => {
  const { otherDay, c, clock, cap, nextGain, reachesCap, nextBeforeEnd, title } = describeTurns(view);
  return (
    <div className={`hq-turn-regen${otherDay ? " other-day" : ""}`} title={title}>
      <span aria-hidden="true">⚡</span>
      {c.isMaxed ? (
        <span className="turn-maxed">Turns MAXED · {cap}/{cap} available</span>
      ) : c.roundEnded ? (
        <span className="hq-turn-max">Round ended · Turns no longer regenerate</span>
      ) : !nextBeforeEnd ? (
        <span className="hq-turn-max">The round ends before your next turn regeneration</span>
      ) : (
        <span className="hq-turn-text">
          <span className="turn-countdown" role="timer" aria-live="off">
            <span className="hq-long">Next +{nextGain} turns in </span>
            <span className="hq-short">+{nextGain} in </span>
            {formatCycleCountdown(c.secsToNextCycle)}
          </span>
          <span className="hq-turn-sep"> · </span>
          <span className="hq-turn-max">
            {reachesCap ? (
              <>
                <span className="hq-long">Full {cap} cap in </span>
                <span className="hq-short">Full in </span>
                {formatMaxDuration(c.secsToMaxTurns)} ({clock})
              </>
            ) : (
              <>
                <span className="hq-long">Round ends before turns reach the cap</span>
                <span className="hq-short">Round ends first</span>
              </>
            )}
          </span>
        </span>
      )}
    </div>
  );
};
