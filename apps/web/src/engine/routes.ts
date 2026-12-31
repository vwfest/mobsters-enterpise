import { GAMEPLAY_PAGES, LEGAL_PAGES } from "./router";

export type AppRoute = "landing" | "play" | "judges" | "privacy" | "terms" | "guide" | "risk";

const LEGACY_HASHES = new Set<string>([
  ...GAMEPLAY_PAGES,
  ...LEGAL_PAGES,
  "targets",
  "activity",
  "online",
]);

export function isLegacyGameHash(hash: string): boolean {
  if (!hash) return false;
  const cleaned = hash
    .trim()
    .replace(/^#+/, "")
    .replace(/^\/+/, "")
    .split(/[?#]/)[0]
    .toLowerCase();
  return LEGACY_HASHES.has(cleaned);
}

export function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "").toLowerCase() || "/";
}

export function resolveRoute(pathname: string, hash: string): AppRoute {
  const path = normalizePath(pathname);
  if (path === "/judges") return "judges";
  if (path === "/play") return "play";
  if (path === "/privacy") return "privacy";
  if (path === "/terms") return "terms";
  if (path === "/guide") return "guide";
  if (path === "/risk") return "risk";
  if (path === "/" || path === "/index.html") {
    return isLegacyGameHash(hash) ? "play" : "landing";
  }
  // Previously any non-root path still opened the existing game.
  return "play";
}
