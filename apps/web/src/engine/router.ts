export type GameplayPageKey = "hq" | "crew" | "rivals" | "bounties" | "live" | "guide";
export type LegalPageKey = "terms" | "privacy" | "risk";
export type PageKey = GameplayPageKey | LegalPageKey;

export const GAMEPLAY_PAGES: readonly GameplayPageKey[] = [
  "hq",
  "crew",
  "rivals",
  "bounties",
  "live",
  "guide",
] as const;

export const LEGAL_PAGES: readonly LegalPageKey[] = [
  "terms",
  "privacy",
  "risk",
] as const;

const VALID_PAGES = new Set<string>([...GAMEPLAY_PAGES, ...LEGAL_PAGES]);

/**
 * Strictly parses a URL hash into a safe PageKey.
 * Legacy "#targets" resolves cleanly to "rivals"; any unknown or malformed hash defaults to "hq".
 */
export function parseHash(rawHash: string): PageKey {
  if (typeof rawHash !== "string") return "hq";
  const cleaned = rawHash
    .trim()
    .replace(/^#+/, "")
    .replace(/^\/+/, "")
    .split(/[?#]/)[0]
    .toLowerCase();

  if (cleaned === "targets") return "rivals";
  if (cleaned === "activity" || cleaned === "online") return "live";
  if (VALID_PAGES.has(cleaned)) return cleaned as PageKey;
  return "hq";
}

export function formatHash(page: PageKey): string {
  return `#${page}`;
}

export function isLegalPage(page: PageKey): page is LegalPageKey {
  return page === "terms" || page === "privacy" || page === "risk";
}
