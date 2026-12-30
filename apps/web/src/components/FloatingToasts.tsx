import React from "react";

export interface ToastItem {
  id: string;
  kind: "info" | "success" | "danger" | "gold";
  title: string;
  detail: string;
  /** How many identical consecutive notifications this toast represents (shown as ×N). */
  count?: number;
}

/** Maximum number of toasts visible at once (keeps phones from being covered). */
export const MAX_VISIBLE_TOASTS = 2;

/**
 * Adds a toast. If the newest visible toast has the same kind, title, and detail,
 * it is collapsed into that toast with an incremented count (e.g. "Bounty Claimed ×3")
 * instead of stacking. The visible stack is capped at MAX_VISIBLE_TOASTS.
 */
export function pushToastItem(prev: ToastItem[], next: ToastItem): ToastItem[] {
  const head = prev[0];
  if (head && head.kind === next.kind && head.title === next.title && head.detail === next.detail) {
    return [{ ...head, id: next.id, count: (head.count ?? 1) + 1 }, ...prev.slice(1)].slice(0, MAX_VISIBLE_TOASTS);
  }
  return [{ ...next, count: 1 }, ...prev].slice(0, MAX_VISIBLE_TOASTS);
}

interface FloatingToastsProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const FloatingToasts: React.FC<FloatingToastsProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <aside className="toast-stack" aria-live="polite" aria-label="Notifications">
      {toasts.slice(0, MAX_VISIBLE_TOASTS).map((t) => (
        <div key={t.id} className={`toast-item ${t.kind}`}>
          <div>
            <div style={{ fontWeight: 800, marginBottom: 2 }}>
              {t.title}
              {(t.count ?? 1) > 1 ? ` ×${t.count}` : ""}
            </div>
            <div style={{ color: "var(--text-secondary)", fontSize: "0.76rem" }}>{t.detail}</div>
          </div>
          <button
            type="button"
            className="toast-close"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      ))}
    </aside>
  );
};
