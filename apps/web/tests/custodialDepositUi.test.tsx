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
import { createButtonGuard } from "../src/components/ActionBusyGuard";
import { createJudgesWorld } from "../src/engine/judgesDemo";
import { getFogOfWarView } from "../src/engine/gameEngine";
import { ONE_USDC } from "../src/engine/constants";
import { fetchDepositCap } from "../src/engine/depositCapClient";

afterEach(() => vi.unstubAllGlobals());

describe("custodial deposit controls", () => {
  const render = (balance: bigint | null | undefined, deposited = 100n * ONE_USDC) => {
    const w = createJudgesWorld();
    const view = getFogOfWarView(w);
    const noop = () => {};
    return renderToStaticMarkup(
      <HqPanel view={view} nextMoveDismissed onDismissNextMove={noop} onDeposit={noop} onWithdraw={noop} onLock={noop}
        onNavigate={noop} wallet={{ connected: false } as any} onOpenWallet={noop}
        depositCap={{ deposited, roundId: view.roundId }} custodialWalletBalance={balance} />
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
    expect(render(null)).toContain("Testnet wallet balance unavailable.");
    expect(render(undefined)).not.toContain("custodial-wallet-balance");
  });

  it("shows $900 remaining after a $100 initial deposit", () => {
    expect(render(0n)).toContain("Round deposit room left: $900 of $1,000");
    expect(depositButton(render(0n, 1000n * ONE_USDC)).disabled).toBe(true);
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
  class Fake extends EventTarget {
    disabled: boolean;
    isConnected = true;
    textContent = "";
    className = "";
    attrs = new Map<string, string>();
    "__reactProps$test" = { disabled: false };
    constructor(public kind: string, disabled = false, label = "") {
      super();
      this.disabled = disabled;
      this.textContent = label;
      this["__reactProps$test"].disabled = disabled;
    }
    getAttribute(k: string) { return this.attrs.get(k) ?? null; }
    setAttribute(k: string, v: string) { this.attrs.set(k, v); }
    removeAttribute(k: string) { this.attrs.delete(k); }
    closest(selector: string) {
      if (selector === ".app-shell" || selector === "button") return this;
      return null;
    }
  }

  function setup(buttons: Fake[]) {
    const doc = new EventTarget() as EventTarget & Record<string, any>;
    doc.body = {};
    doc.querySelectorAll = () => buttons;
    class Observer { observe() {} disconnect() {} }
    vi.stubGlobal("Element", Fake);
    vi.stubGlobal("MutationObserver", Observer);
    vi.stubGlobal("document", doc);
    const guard = createButtonGuard();
    const unmount = guard.mount();
    const click = (b: Fake) => {
      const e = new Event("click", { cancelable: true });
      Object.defineProperty(e, "target", { value: b });
      doc.dispatchEvent(e);
      return e;
    };
    return { guard, unmount, click };
  }

  it("locks only the initiating button and restores each button independently", () => {
    const deposit = new Fake("deposit", false, "Deposit");
    const withdraw = new Fake("withdraw", false, "Withdraw");
    const already = new Fake("already", true, "Unavailable");
    const nav = new Fake("nav", false, "Navigate");
    const { guard, unmount, click } = setup([deposit, withdraw, already, nav]);

    click(deposit);
    guard.start(guard.currentKey("deposit")!);
    expect(deposit.disabled).toBe(true);
    expect(withdraw.disabled).toBe(false);
    expect(nav.disabled).toBe(false);
    expect(click(deposit).defaultPrevented).toBe(true);
    expect(guard.has("deposit")).toBe(true);

    expect(click(withdraw).defaultPrevented).toBe(false);
    guard.start("withdraw");
    expect(withdraw.disabled).toBe(true);

    guard.finish("withdraw");
    expect(withdraw.disabled).toBe(false);
    expect(deposit.disabled).toBe(true);

    deposit["__reactProps$test"].disabled = true;
    guard.finish("deposit");
    expect(deposit.disabled).toBe(true);
    expect(deposit.getAttribute("aria-busy")).toBeNull();
    expect(already.disabled).toBe(true);
    expect(guard.count()).toBe(0);
    unmount();
  });

  it("keeps a remounted pending control disabled and re-enables it afterward", () => {
    const original = new Fake("a", false, "Hire");
    const buttons = [original];
    const { guard, unmount, click } = setup(buttons);
    click(original);
    guard.start("hire");
    original.isConnected = false;
    const replacement = new Fake("a", false, "Hire");
    buttons[0] = replacement;
    // Starting another action reapplies pending locks.
    click(new Fake("b", false, "Other"));
    guard.start("other");
    expect(replacement.disabled).toBe(true);
    guard.finish("hire");
    expect(replacement.disabled).toBe(false);
    guard.finish("other");
    unmount();
  });
});
