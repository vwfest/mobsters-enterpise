import React from "react";

export interface ToastItem {
  id: string;
  kind: "info" | "success" | "danger" | "gold";
  title: string;
  detail: string;
}

interface FloatingToastsProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const FloatingToasts: React.FC<FloatingToastsProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <aside className="toast-stack" aria-live="polite" aria-label="Notifications">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.kind}`}>
          <div>
            <div style={{ fontWeight: 800, marginBottom: 2 }}>{t.title}</div>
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
