import { memo, useEffect, useRef } from "react";

export function formatRoundCountdown(seconds: number) {
  const remaining = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0;
  return {
    ended: remaining === 0,
    urgent: remaining > 0 && seconds < 3600,
    days: Math.floor(remaining / 86400),
    hours: Math.floor((remaining % 86400) / 3600),
    minutes: Math.floor((remaining % 3600) / 60),
    seconds: remaining % 60,
  };
}

interface RoundHeaderProps {
  roundId: number;
  roundEnd: number;
  now: number;
  wallClockOffset: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Updates only its own DOM nodes; the rest of the game does not render on this timer. */
export const RoundHeader = memo(function RoundHeader({ roundId, roundEnd, now, wallClockOffset }: RoundHeaderProps) {
  const root = useRef<HTMLElement>(null);
  const units = useRef<HTMLDivElement>(null);
  const ended = useRef<HTMLDivElement>(null);
  const initial = formatRoundCountdown(roundEnd - now);

  useEffect(() => {
    const anchorMs = Date.now();
    let timer: number | undefined;
    const update = () => {
      const elapsed = Math.max(0, (Date.now() - anchorMs) / 1000);
      const clockNow = wallClockOffset !== 0
        ? Math.max(now, Date.now() / 1000 + wallClockOffset)
        : now + elapsed;
      const left = roundEnd - clockNow;
      const c = formatRoundCountdown(left >= 1 ? Math.floor(left) : left);
      if (root.current) {
        root.current.classList.toggle("urgent", c.urgent);
        root.current.classList.toggle("ended", c.ended);
      }
      if (units.current) {
        units.current.hidden = c.ended;
        const values = [String(c.days), pad(c.hours), pad(c.minutes), pad(c.seconds)];
        units.current.querySelectorAll("strong").forEach((el, i) => {
          if (el.textContent !== values[i]) el.textContent = values[i];
        });
      }
      if (ended.current) ended.current.hidden = !c.ended;
      if (c.ended && timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    update();
    if (roundEnd > now) timer = window.setInterval(update, 1000);
    return () => {
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [roundId, roundEnd, now, wallClockOffset]);

  return (
    <section ref={root} className={"home-round" + (initial.urgent ? " urgent" : "") + (initial.ended ? " ended" : "")}
      aria-label="Round countdown" data-testid="home-round">
      <h2>Round #{roundId}</h2>
      <div className="home-round-units" ref={units} hidden={initial.ended} role="timer" aria-live="off">
        {[
          [String(initial.days), "Days"],
          [pad(initial.hours), "Hrs"],
          [pad(initial.minutes), "Mins"],
          [pad(initial.seconds), "Secs"],
        ].map(([value, label], i) => (
          <div className="home-round-unit" key={label}>
            {i > 0 && <span className="home-round-colon" aria-hidden="true">:</span>}
            <div><strong>{value}</strong><small>{label}</small></div>
          </div>
        ))}
      </div>
      <div ref={ended} className="home-round-ended" hidden={!initial.ended}>Round ended</div>
    </section>
  );
});
