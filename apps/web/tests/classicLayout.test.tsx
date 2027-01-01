import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Root } from "../src/Root";
import { ClassicOwnStats, ClassicPromoTiles, ClassicSectionHeader, PlayerAvatar } from "../src/components/ClassicChrome";
import { createJudgesWorld } from "../src/engine/judgesDemo";
import { getFogOfWarView } from "../src/engine/gameEngine";
import { CrewPanel } from "../src/components/CrewPanel";
import { TargetsPanel } from "../src/components/TargetsPanel";

const judgesHtml = (hash = "") =>
  renderToStaticMarkup(<Root location={{ pathname: "/judges", hash }} />);

describe("classic layout preview", () => {
  it("keeps the main navigation tabs", () => {
    const html = judgesHtml();
    for (const label of ["HQ", "Crew", "Rivals", "Bounties", "Live", "How to Play"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("desktop-tabs");
    expect(html).toContain("mobile-dock");
  });

  it("renders the classic utility bar, stat strip and quick links with real controls", () => {
    const html = judgesHtml();
    expect(html).toContain("classic-utility");
    expect(html).toContain("classic-statstrip");
    expect(html).toContain("classic-quicklinks");
    expect(html).toContain("Demo &amp; Proof");
    expect(html).toContain("hud-vault-total");
    expect(html).toContain("hud-online-pill");
    expect(html).toContain("Raid alerts");
  });

  it("keeps HQ deposit, withdraw, lock and hire controls", () => {
    const hq = judgesHtml("#hq");
    expect(hq).toContain("deposit-btn");
    expect(hq).toContain("Withdraw");
    expect(hq).toContain("Lock 50%");
    expect(hq).toContain("Hire →");
    const crew = renderToStaticMarkup(<CrewPanel view={getFogOfWarView(createJudgesWorld())} onHire={() => {}} />);
    expect(crew).toContain("Hire x");
    expect(crew).toContain("Max (");
  });

  it("keeps rival scout and attack controls and the shield status", () => {
    const rivals = renderToStaticMarkup(<TargetsPanel view={getFogOfWarView(createJudgesWorld())} onScout={() => {}} onAttack={() => {}} />);
    expect(rivals).toMatch(/Scout /);
    expect(rivals).toMatch(/Launch |Hire .* to Launch|Target Protected|Protected by Rank/);
    const hq = judgesHtml("#hq");
    expect(hq).toMatch(/Shield|Exposed/);
  });

  it("promo tiles and quick links only point at real Mobsters sections", () => {
    const html = renderToStaticMarkup(<ClassicPromoTiles onNavigate={() => {}} />);
    for (const label of ["Bounties", "Revenge", "Bot Thief", "Scout"]) expect(html).toContain(label);
    for (const foreign of ["Hospital", "Travel", "Businesses", "Send Money", "Produce", "Black Market", "Mafia Inferno"]) {
      expect(html).not.toContain(foreign);
      expect(judgesHtml()).not.toContain(foreign);
    }
  });

  it("section header renders for each game page and not for legal pages", () => {
    for (const page of ["hq", "crew", "rivals", "bounties", "live", "guide"] as const) {
      const html = renderToStaticMarkup(<ClassicSectionHeader page={page} onNavigate={() => {}} />);
      expect(html).toContain("classic-section-head");
      expect(html).toContain("+ More");
    }
    expect(renderToStaticMarkup(<ClassicSectionHeader page="terms" onNavigate={() => {}} />)).toBe("");
  });

  it("uses the owner's skeleton avatar image", () => {
    const html = renderToStaticMarkup(<PlayerAvatar tier={5} />);
    expect(html).toContain("/art/classic-avatar.webp");
  });

  it("footer stat grid shows the signed-in player's own stats", () => {
    const view = getFogOfWarView(createJudgesWorld());
    const html = renderToStaticMarkup(<ClassicOwnStats view={view} />);
    for (const label of ["Turns", "Vault", "Unlocked", "Locked", "Thugs", "Hitmen", "Bodyguards", "Power", "Shield", "Score"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain(view.myEnterprise.name);
  });
});
