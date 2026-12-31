import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error node built-in, no @types/node in this project
import { readFileSync, readdirSync } from "node:fs";
import { Root } from "../src/Root";
import { HqPanel } from "../src/components/HqPanel";
import { createInitialWorld, getFogOfWarView } from "../src/engine/gameEngine";
import { DISCONNECTED_WALLET } from "../src/engine/wallet";
import { buildSignInMessage } from "../api/auth";

const stubWindow = (pathname: string) =>
  vi.stubGlobal("window", { location: { pathname, hash: "", search: "" }, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });

afterEach(() => vi.unstubAllGlobals());

/** Visible text plus user-facing attributes, ignoring deliberate non-visible storage keys. */
function visible(html: string): string {
  return html
    .replace(/mobsters_enterpise_[a-z0-9_]*/g, "")
    .replace(/<[^>]*>/g, " ")
    + " " + [...html.matchAll(/(?:alt|title|aria-label|placeholder|content|href)="([^"]*)"/g)].map((m) => m[1]).join(" ");
}

describe("brand spelling", () => {
  it.each(["/", "/play", "/judges", "/privacy", "/terms"])("%s never shows the misspelled name", (path) => {
    stubWindow(path);
    const html = renderToStaticMarkup(React.createElement(Root, { location: { pathname: path, hash: "" } }));
    expect(html.length).toBeGreaterThan(200);
    expect(visible(html).toLowerCase()).not.toContain("enterpise");
  });

  it("the /play HQ hero banner spells enterprise", () => {
    const view = getFogOfWarView(createInitialWorld());
    const html = renderToStaticMarkup(
      <HqPanel view={view} nextMoveDismissed onDismissNextMove={() => {}} onDeposit={() => {}} onWithdraw={() => {}} onLock={() => {}} onNavigate={() => {}} wallet={DISCONNECTED_WALLET} onOpenWallet={() => {}} />,
    );
    expect(html).toContain("hq-hero-wordmark");
    const wordmark = /hq-hero-wordmark">([\s\S]*?)<\/h1>/.exec(html)![1].replace(/<[^>]*>/g, "");
    expect(wordmark).toBe("mobsters-enterprise");
    expect(visible(html).toLowerCase()).not.toContain("enterpise");
  });

  it("the wallet sign-in message spells enterprise", () => {
    expect(buildSignInMessage("G" + "A".repeat(55), "n", "2027-01-01T00:00:00Z")).not.toContain("enterpise");
  });

  it("source files contain the misspelling only in deliberate non-visible keys", () => {
    const root = new URL("../", import.meta.url);
    const files: string[] = [];
    const walk = (dir: URL) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name === "dist") continue;
        const next = new URL(e.name + (e.isDirectory() ? "/" : ""), dir);
        if (e.isDirectory()) walk(next);
        else if (/\.(tsx?|css|html|json|webmanifest|svg)$/.test(e.name) && !e.name.includes("brandSpelling")) files.push(next.pathname);
      }
    };
    walk(root);
    const allowed = [
      /mobsters_enterpise_[a-z0-9_]*/g, // localStorage / channel keys
      /mobsters-enterpise:custody[^"]*/g, // custody key derivation
      /mobsters-enterpise:" \+ purpose/g, // session key derivation
      /"https:\/\/mobsters-enterpise\.vercel\.app"/g, // old domain, redirects
      /mobsters-enterpise-\[a-z0-9-\]/g, // old preview origin pattern
      /"mobstersenterpise"/g, // reserved username
      /"mobsters_enterpise"/g,
    ];
    const hits: string[] = [];
    for (const f of files) {
      let text = readFileSync(f, "utf8") as string;
      if (!/enterpise/i.test(text)) continue;
      for (const a of allowed) text = text.replace(a, "");
      if (/enterpise/i.test(text)) hits.push(f);
    }
    expect(hits).toEqual([]);
  });
});
