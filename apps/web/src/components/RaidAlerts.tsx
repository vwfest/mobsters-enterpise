import { hideAddresses } from "../engine/account";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatUsdc } from "../engine/constants";
import {
  alertStorageKey, alertTimeAgo, loadReadAlerts, markAllAlertsRead, unreadAlerts,
  type AlertMode, type RaidAlert,
} from "../engine/raidAlerts";

export const RaidAlertList: React.FC<{ alerts: RaidAlert[]; read: string[]; now: number }> = ({ alerts, read, now }) => {
  if (alerts.length === 0) {
    return <p className="raid-alerts-empty">No incoming raids yet. You're all clear.</p>;
  }
  const seen = new Set(read);
  return (
    <ul className="raid-alerts-list">
      {alerts.map((a) => (
        <li key={a.key} className={"raid-alert" + (seen.has(a.key) ? "" : " unread")}>
          <div className="raid-alert-top">
            <strong>{hideAddresses(a.attackerName)}</strong>
            <span className={a.won ? "emerald" : "crimson"}>{a.won ? "Won · Defended" : "Lost · Raided"}</span>
          </div>
          <div className="raid-alert-meta">
            <span>{a.method}</span>
            <span>{a.won ? "Defended · " + formatUsdc(0n) + " lost" : "Lost " + formatUsdc(a.lost)} test USDC</span>
          </div>
          <div className="raid-alert-time">
            {!seen.has(a.key) && <span className="raid-alert-new">New</span>}
            {alertTimeAgo(now, a.timestamp)}
          </div>
        </li>
      ))}
    </ul>
  );
};

interface RaidAlertsProps {
  mode: AlertMode;
  profileId: string;
  profileName: string;
  alerts: RaidAlert[];
  now: number;
  onNewHits: (alerts: RaidAlert[]) => void;
}

export const RaidAlerts: React.FC<RaidAlertsProps> = ({ mode, profileId, profileName, alerts, now, onNewHits }) => {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<string[]>(() => loadReadAlerts(mode, profileId));
  const button = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const known = useRef<Set<string> | null>(null);
  const unread = unreadAlerts(alerts, read);
  const seen = useMemo(() => read, [read]);

  useEffect(() => {
    const key = alertStorageKey(mode, profileId);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key || e.key === null) setRead(loadReadAlerts(mode, profileId));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [mode, profileId]);

  const notify = useRef(onNewHits);
  notify.current = onNewHits;
  const unreadRef = useRef(unread);
  unreadRef.current = unread;
  useEffect(() => {
    const previous = known.current;
    known.current = new Set(alerts.map((a) => a.key));
    if (!previous) return;
    const fresh = unreadRef.current.filter((a) => !previous.has(a.key));
    if (fresh.length > 0) notify.current(fresh);
  }, [alerts]);

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div className="raid-alerts">
      <button
        ref={button}
        type="button"
        className="raid-alerts-btn"
        aria-label={"Raid alerts" + (unread.length ? ", " + unread.length + " unread" : "")}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Raid alerts"
        data-testid="raid-alerts-btn"
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
          <path d="M10 21h4" />
        </svg>
        {unread.length > 0 && (
          <span className="raid-alerts-badge" data-testid="raid-alerts-badge">
            {unread.length > 99 ? "99+" : unread.length}
          </span>
        )}
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div className="raid-alerts-backdrop" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
          <section className="raid-alerts-panel" role="dialog" aria-labelledby="raid-alerts-title" data-testid="raid-alerts-panel">
            <div className="raid-alerts-header">
              <div>
                <h2 id="raid-alerts-title">Raid Alerts</h2>
                <div className="card-sub">{profileName} · {unread.length} unread</div>
              </div>
              <button ref={closeButton} type="button" className="raid-alerts-close" onClick={close} aria-label="Close raid alerts">✕</button>
            </div>
            <div className="raid-alerts-toolbar">
              <span>Incoming raids · Test USDC</span>
              <button type="button" className="btn btn-ghost" disabled={unread.length === 0}
                onClick={() => setRead(markAllAlertsRead(mode, profileId, alerts))}>
                Mark all read
              </button>
            </div>
            <RaidAlertList alerts={alerts} read={seen} now={now} />
          </section>
        </div>,
        document.body
      )}
    </div>
  );
};
