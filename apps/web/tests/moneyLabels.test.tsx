import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FloatingHud } from "../src/components/FloatingHud";
import { HomeStats } from "../src/components/HomeSummary";
import { chainHireView } from "../src/engine/maxHire";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";
import { DISCONNECTED_WALLET } from "../src/engine/wallet";
import { formatUsdc } from "../src/engine/constants";

// Owner account on Dec 31, 2026 (stroops): cash 3,387,000,000; locked 918,500,000.
const chain = {
  turns: 1, pendingBonusTurns: 0, lastTurnTs: 1798729402, ledgerTime: 1798736562, roundId: 1, roundEnd: 1798916107,
  cash: "3387000000", lockedCash: "918500000", hireUsdcCost: "1000000", settled: false,
  hitmen: 6, thugs: 1649, bodyguards: 593, wins: 0, losses: 0, protectionUntil: 1798748002, peakPower: 23678,
  attackBoostUntil: 0, defenseBoostUntil: 0, roundStart: 1798656907, bountyPool: "2842020000", botThiefStash: "53347500", name: "Owner",
};

describe("money labels match their source", () => {
  it("labels the header chip as the total vault and keeps Cash on Hand as unlocked", () => {
    const view = chainHireView(getFogOfWarView(createInitialWorld(1798736562)), chain as any, 0);
    expect(view.myEnterprise.cash).toBe(3387000000n);
    expect(view.myUnlockedCash).toBe(2468500000n);
    const hud = renderToStaticMarkup(
      <FloatingHud view={view} cashView={view} profileCount={1} onOpenProfiles={() => {}} onOpenDemoDrawer={() => {}} onGoHome={() => {}} onlineCount={0} onOpenLive={() => {}} wallet={DISCONNECTED_WALLET} onOpenWallet={() => {}} />,
    );
    const chip = /hud-vault-total">([^<]*)</.exec(hud);
    expect(chip?.[1]).toBe(formatUsdc(3387000000n));
    expect(hud).toContain(">Vault</span>");
    const stats = renderToStaticMarkup(<HomeStats view={view} />);
    expect(stats).toContain("Cash on Hand");
    expect(stats).toContain(formatUsdc(2468500000n));
    expect(stats).toContain(formatUsdc(918500000n));
    expect(formatUsdc(3387000000n)).toBe("$338.70");
    expect(formatUsdc(2468500000n)).toBe("$246.85");
  });
});
