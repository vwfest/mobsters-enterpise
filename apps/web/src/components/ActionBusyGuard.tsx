import { useEffect, useMemo, useState } from "react";

function intendedDisabled(button: HTMLButtonElement): boolean {
  const key = Object.keys(button).find((k) => k.startsWith("__reactProps$"));
  if (!key) return false;
  const props = (button as unknown as Record<string, { disabled?: boolean }>)[key];
  return Boolean(props?.disabled);
}

interface Pending {
  buttons: Set<HTMLButtonElement>;
  signature: string | null;
}

function signatureOf(button: HTMLButtonElement): string {
  const testId = button.getAttribute("data-testid");
  if (testId) return "id:" + testId;
  return "label:" + button.className + ":" + (button.textContent ?? "");
}

/** Tracks each pending action independently so other game controls remain usable. */
export function createButtonGuard() {
  const pending = new Map<string, Pending>();
  let clicked: HTMLButtonElement | null = null;
  let clickTimer: ReturnType<typeof setTimeout> | null = null;
  let observer: MutationObserver | null = null;
  let onChange: (count: number) => void = () => {};

  const buttonFrom = (target: EventTarget | null): HTMLButtonElement | null => {
    if (typeof Element === "undefined" || !(target instanceof Element)) return null;
    const button = target.closest("button") as HTMLButtonElement | null;
    return button && button.closest(".app-shell") ? button : null;
  };
  const owner = (button: HTMLButtonElement): Pending | undefined => {
    for (const p of pending.values()) if (p.buttons.has(button)) return p;
    return undefined;
  };
  const apply = () => {
    for (const p of pending.values()) {
      const original = [...p.buttons][0];
      if (original && !original.isConnected && p.signature) {
        const matches = [...document.querySelectorAll<HTMLButtonElement>(".app-shell button")]
          .filter((b) => !owner(b) && signatureOf(b) === p.signature);
        if (matches.length === 1) p.buttons.add(matches[0]);
      }
      for (const b of p.buttons) {
        if (!b.disabled) b.disabled = true;
        if (b.getAttribute("aria-busy") !== "true") b.setAttribute("aria-busy", "true");
      }
    }
  };
  const capture = (event: Event) => {
    const button = buttonFrom(event.target);
    if (button && owner(button)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      clicked = null;
      return;
    }
    clicked = button;
    if (clickTimer) clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { clicked = null; clickTimer = null; }, 0);
  };

  return {
    setListener(fn: (count: number) => void) { onChange = fn; },
    mount() {
      document.addEventListener("click", capture, true);
      observer = new MutationObserver(() => { if (pending.size) apply(); });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
      apply();
      return () => {
        document.removeEventListener("click", capture, true);
        observer?.disconnect();
        observer = null;
        if (clickTimer) clearTimeout(clickTimer);
        clickTimer = null;
        clicked = null;
      };
    },
    currentKey(actionKey?: string): string | null {
      if (actionKey) return actionKey;
      return clicked ? signatureOf(clicked) : null;
    },
    has(key: string) { return pending.has(key); },
    count() { return pending.size; },
    start(key: string) {
      const p: Pending = { buttons: new Set(), signature: clicked ? signatureOf(clicked) : null };
      if (clicked) p.buttons.add(clicked);
      pending.set(key, p);
      clicked = null;
      if (typeof document !== "undefined") apply();
      onChange(pending.size);
    },
    finish(key: string) {
      const p = pending.get(key);
      if (!p) return;
      pending.delete(key);
      for (const b of p.buttons) {
        if (!owner(b)) {
          b.disabled = intendedDisabled(b);
          b.removeAttribute("aria-busy");
        }
      }
      onChange(pending.size);
    },
  };
}

export function useActionBusyGuard(enabled: boolean) {
  const guard = useMemo(() => createButtonGuard(), []);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    guard.setListener(setCount);
    return guard.mount();
  }, [guard, enabled]);
  return { guard, count };
}

export function ActionBusyNote({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <div className="action-busy-note" role="status" data-testid="action-busy">
      {count === 1 ? "Sending action to Testnet…" : "Sending " + count + " actions to Testnet…"}
    </div>
  );
}
