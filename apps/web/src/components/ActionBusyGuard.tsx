import { useEffect } from "react";

function intendedDisabled(button: HTMLButtonElement): boolean | null {
  const key = Object.keys(button).find((k) => k.startsWith("__reactProps$"));
  if (!key) return null;
  const props = (button as unknown as Record<string, { disabled?: boolean }>)[key];
  return Boolean(props?.disabled);
}

/** Disables game controls while a live action is in flight. Navigation and toast dismissal remain available. */
export function ActionBusyGuard({ busy }: { busy: boolean }) {
  useEffect(() => {
    if (!busy) return;
    const allowed = (button: HTMLButtonElement) => Boolean(button.closest("nav, .mobile-dock, .toast-stack"));
    const touched = new Set<HTMLButtonElement>();
    const block = (event: Event) => {
      const target = event.target instanceof Element ? event.target.closest("button") : null;
      if (!target || allowed(target) || !target.closest(".app-shell")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const apply = () => {
      document.querySelectorAll<HTMLButtonElement>(".app-shell button").forEach((button) => {
        if (allowed(button)) return;
        touched.add(button);
        if (!button.disabled) button.disabled = true;
        if (button.getAttribute("aria-busy") !== "true") button.setAttribute("aria-busy", "true");
      });
    };
    apply();
    document.addEventListener("click", block, true);
    const observer = new MutationObserver(apply);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
    return () => {
      observer.disconnect();
      document.removeEventListener("click", block, true);
      touched.forEach((button) => {
        button.disabled = intendedDisabled(button) ?? false;
        button.removeAttribute("aria-busy");
      });
    };
  }, [busy]);

  if (!busy) return null;
  return (
    <div className="action-busy-note" role="status" data-testid="action-busy">
      Sending action to Testnet…
    </div>
  );
}
