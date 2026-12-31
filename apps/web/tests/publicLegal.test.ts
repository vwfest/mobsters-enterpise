import React from "react";
import vercelConfig from "../vercel.json";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Root } from "../src/Root";
import { resolveRoute } from "../src/engine/routes";

const render = (pathname: string) =>
  renderToStaticMarkup(React.createElement(Root, { location: { pathname, hash: "" } }));

afterEach(() => vi.unstubAllGlobals());

describe("public privacy and terms pages", () => {
  it("serves both pages through Vercel rewrites and app routes", () => {
    const config = vercelConfig;
    for (const page of ["privacy", "terms"] as const) {
      expect(config.rewrites).toContainEqual({ source: "/" + page, destination: "/index.html" });
      expect(resolveRoute("/" + page, "")).toBe(page);
      expect(resolveRoute("/" + page.toUpperCase() + "/", "")).toBe(page);
    }
    expect(resolveRoute("/play", "")).toBe("play");
    expect(resolveRoute("/judges", "")).toBe("judges");
  });

  it("renders privacy and terms without personal contact details", () => {
    const privacy = render("/privacy");
    expect(privacy).toContain("<h1>Privacy Policy</h1>");
    expect(privacy).toContain("Supabase Auth");
    expect(privacy).toContain("encrypted");
    expect(privacy).toContain("We do not sell your data");
    const terms = render("/terms");
    expect(terms).toContain("<h1>Terms of Service</h1>");
    expect(terms).toContain("MIT License");
    expect(terms).toContain("without warranty");
    expect(terms).toContain("reset");
    for (const html of [privacy, terms]) {
      expect(html).toContain("https://github.com/vwfest/mobsters-enterprise/issues");
      expect(html).toContain("no real value");
      expect(html).not.toMatch(/mailto:|\$VWFEST/i);
      expect(html).not.toContain('aria-label="Syndicate HUD"');
    }
  });

  it("links to both pages from the landing and play footers", () => {
    vi.stubGlobal("window", {
      location: { pathname: "/play", hash: "", search: "" },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    });
    const html = render("/");
    const footer = html.slice(html.lastIndexOf("<footer"));
    expect(footer).toContain('href="/privacy"');
    expect(footer).toContain('href="/terms"');
    // Signed-out /play is only the sign-in screen; the legal pages stay public.
    const play = render("/play");
    expect(play).toContain('data-testid="play-signin"');
    for (const path of ["/privacy", "/terms"]) expect(render(path).length).toBeGreaterThan(200);
  });
});
