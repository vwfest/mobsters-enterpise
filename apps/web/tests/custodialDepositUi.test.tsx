import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi, afterEach } from "vitest";

const hooks = vi.hoisted(() => ({ effect: null as null | (() => void | (() => void)) }));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useEffect: (fn: () => void | (() => void)) => { hooks.effect = fn; },
  };
});

import { HqPanel } from "../src/components/HqPanel";
import { ActionBusyGuard } from "../src/components/ActionBusyGuard";
import { createJudgesWorld } from "../src/engine/judgesDemo";
import { getFogOfWarView } from "../src/engine/gameEngine";
import { ONE_USDC } from "../src/engine/constants";
import { fetchDepositCap } from "../src/engine/depositCapClient";

afterEach(() => vi.unstubAllGlobals());

describe("custodial deposit controls", () => {
  const render = (balance: bigint | null | undefined, busy = false, deposited = 100n * ONE_USDC) => {
    const w = createJudgesWorld();
    const view = getFogOfWarView(w);
    const noop = () => {};
    return renderToStaticMarkup(
      <HqPanel view={view} nextMoveDismissed onDismissNextMove={noop} onDeposit={noop} onWithdraw={noop} onLock={noop}
        onNavigate={noop} wallet={{ connected: false } as any} onOpenWallet={noop}
        depositCap={{ deposited, roundId: view.roundId }} custodialWalletBalance={balance} actionBusy={busy} />
    );
  };
  const depositButton = (html: string) => {
    const m = /<button[^>]*data-testid="deposit-btn"[^>]*>([\s\S]*?)<\/button>/.exec(html);
    expect(m).not.toBeNull();
    return { html: m![0], text: m![1], disabled: / disabled=""/.test(m![0]) };
  };

  it("shows wallet balance and disables deposits above it", () => {
    for (const balance of [0n, 25n * ONE_USDC - 1n]) {
      const html = render(balance);
      expect(html).toContain("Available in your Testnet account wallet:");
      expect(depositButton(html)).toMatchObject({ text: "Not enough Test USDC in your wallet", disabled: true });
    }
    for (const balance of [25n * ONE_USDC, 100n * ONE_USDC]) {
      expect(depositButton(render(balance))).toMatchObject({ text: "Deposit $25.00", disabled: false });
    }
    expect(depositButton(render(100n * ONE_USDC, true)).disabled).toBe(true);
    expect(render(null)).toContain("Testnet wallet balance unavailable.");
    expect(render(undefined)).not.toContain("custodial-wallet-balance");
  });

  it("shows $900 remaining after a $100 initial deposit", () => {
    expect(render(0n)).toContain("Round deposit room left: $900 of $1,000");
    expect(depositButton(render(0n, false, 1000n * ONE_USDC)).disabled).toBe(true);
  });

  it("requests the Google account cap and makes no requests in the judges sandbox", async () => {
    const f = vi.fn(async () => Response.json({ configured: true, round_id: 1, deposited_stroops: "1000000000" }));
    vi.stubGlobal("fetch", f);
    vi.stubGlobal("window", { location: { pathname: "/play", hash: "" } });
    expect((await fetchDepositCap(true))?.deposited).toBe(1000000000n);
    expect((f.mock.calls[0] as unknown[])[0]).toBe("/api/deposit-cap?mode=custodial");
    vi.stubGlobal("window", { location: { pathname: "/judges", hash: "" } });
    expect(await fetchDepositCap(true)).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("in-flight button guard", () => {
  it("disables game buttons, preserves navigation, and restores the latest disabled state", () => {
    class Fake extends EventTarget {
      disabled: boolean;
      attrs = new Map<string, string>();
      constructor(public kind: string, disabled = false) { super(); this.disabled = disabled; this["__reactProps$test"].disabled = disabled; }
      "__reactProps$test" = { disabled: false };
      getAttribute(k: string) { return this.attrs.get(k) ?? null; }
      setAttribute(k: string, v: string) { this.attrs.set(k, v); }
      removeAttribute(k: string) { this.attrs.delete(k); }
      closest(selector: string) {
        if (selector === ".app-shell") return this;
        if (selector === "button") return this;
        return this.kind === "nav" && selector.includes("nav") ? this : null;
      }
    }
    const action = new Fake("action");
    const already = new Fake("action", true);
    const nav = new Fake("nav");
    const body = new EventTarget();
    let disconnected = false;
    class Observer {
      observe() {}
      disconnect() { disconnected = true; }
    }
    vi.stubGlobal("Element", Fake);
    vi.stubGlobal("MutationObserver", Observer);
    vi.stubGlobal("document", {
      body,
      querySelectorAll: () => [action, already, nav],
      addEventListener: body.addEventListener.bind(body),
      removeEventListener: body.removeEventListener.bind(body),
    });

    ActionBusyGuard({ busy: true });
    const cleanup = hooks.effect!();
    expect(action.disabled).toBe(true);
    expect(already.disabled).toBe(true);
    expect(nav.disabled).toBe(false);

    action["__reactProps$test"].disabled = true;
    already["__reactProps$test"].disabled = false;
    if (cleanup) cleanup();
    expect(disconnected).toBe(true);
    expect(action.disabled).toBe(true);
    expect(already.disabled).toBe(false);
    expect(action.getAttribute("aria-busy")).toBeNull();

    expect(ActionBusyGuard({ busy: false })).toBeNull();
    expect(hooks.effect!()).toBeUndefined();
  });
});
