import { memo, useEffect, useRef } from "react";
import type { FogOfWarView } from "../engine/gameEngine";
import { formatDuration } from "../engine/constants";
import { ShieldArt } from "./Icons";

interface FinalShieldsBannerProps {
  view: Pick<FogOfWarView, "now" | "roundEnd" | "wallClockOffset" | "finalShieldsDown">;
}

/** Shown only during the final 24 hours of a round, when every new-player shield is down. */
export const FinalShieldsBanner = memo(function FinalShieldsBanner({ view }: FinalShieldsBannerProps) {
  const clock = useRef<HTMLSpanElement>(null);
  const { now, roundEnd, wallClockOffset, finalShieldsDown } = view;

  useEffect(() => {
    if (!finalShieldsDown) return;
    const anchorMs = Date.now();
    const update = () => {
      const elapsed = Math.max(0, (Date.now() - anchorMs) / 1000);
      const clockNow = wallClockOffset !== 0
        ? Math.max(now, Date.now() / 1000 + wallClockOffset)
        : now + elapsed;
      const left = Math.max(0, Math.floor(roundEnd - clockNow));
      if (clock.current) clock.current.textContent = formatDuration(left);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [now, roundEnd, wallClockOffset, finalShieldsDown]);

  if (!finalShieldsDown) return null;
  return (
    <div className="final-shields-banner" role="status" data-testid="final-shields-banner">
      <ShieldArt size={16} />
      <strong>Final 24h: protection is off for everyone</strong>
      <span className="final-shields-detail">
        Anyone can be raided. Syndicate Rank protection still applies.
      </span>
      <span className="final-shields-countdown">
        Round ends in <span ref={clock}>{formatDuration(Math.max(0, Math.floor(roundEnd - now)))}</span>
      </span>
    </div>
  );
});
