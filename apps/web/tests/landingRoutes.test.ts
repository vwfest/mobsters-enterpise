import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Root } from "../src/Root";
import { resolveRoute } from "../src/engine/routes";

const render = (pathname: string, hash = "") =>
  renderToStaticMarkup(React.createElement(Root, { location: { pathname, hash } }));

afterEach(() => vi.unstubAllGlobals());

describe("landing page and routes", () => {
  it("renders the landing page with Play, Hackathon Judges, and footer links", () => {
    const html = render("/");
    expect(html).toContain("MOBSTERS-ENTERPISE");
    expect(html).toContain('href="/play"');
    expect(html).toContain('href="/judges"');
    expect(html).toContain("Hackathon Judges");
    expect(html).toContain("test USDC has no real value");
    for (const page of ["guide", "risk"]) {
      expect(html).toContain('href="/play#' + page + '"');
    }
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
  });

  it("opens existing game deep links from old and new URLs", () => {
    for (const hash of ["#hq", "#crew", "#rivals", "#targets", "#bounties", "#live", "#activity", "#online", "#guide", "#terms", "#privacy", "#risk", "#/rivals", "#RIVALS"]) {
      expect(resolveRoute("/", hash)).toBe("play");
      expect(resolveRoute("/play", hash)).toBe("play");
    }
    expect(resolveRoute("/play/", "")).toBe("play");
    expect(resolveRoute("/judges/", "")).toBe("judges");
    expect(resolveRoute("/", "#unknown")).toBe("landing");
    expect(resolveRoute("/", "")).toBe("landing");
  });

  it("renders the existing game on /play and legacy links", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("window", {
      location: { pathname: "/play", hash: "#privacy", search: "" },
      localStorage: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
        removeItem: (k: string) => void data.delete(k),
      },
    });
    for (const path of ["/play", "/"]) {
      const html = render(path, "#privacy");
      expect(html).toContain('aria-label="Syndicate HUD"');
      expect(html).toContain("Privacy");
      expect(html).not.toContain('id="landing-title"');
    }
  });
});
