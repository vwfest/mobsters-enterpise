import React, { useEffect, useState } from "react";
import { App } from "./App";
import { LandingPage } from "./components/LandingPage";
import { PublicLegalPage } from "./components/PublicLegalPage";
import { normalizePath, resolveRoute } from "./engine/routes";

export interface RootLocation {
  pathname: string;
  search?: string;
  hash: string;
}

export const Root: React.FC<{ location?: RootLocation }> = ({ location }) => {
  const [current, setCurrent] = useState<RootLocation>(() => location ?? {
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
  });
  const route = resolveRoute(current.pathname, current.hash);

  useEffect(() => {
    if (location) return;
    const update = () => setCurrent({
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
    });
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
    };
  }, [location]);

  useEffect(() => {
    if (location) return;
    const path = normalizePath(current.pathname);
    if (route === "play" && (path === "/" || path === "/index.html")) {
      // Keep old bookmarked game hashes working and give them the canonical URL.
      window.history.replaceState(
        window.history.state,
        "",
        `/play${window.location.search}${window.location.hash}`
      );
    }
  }, [location, current, route]);

  if (route === "landing") return <LandingPage />;
  if (route === "privacy" || route === "terms" || route === "risk" || route === "guide") return <PublicLegalPage page={route} />;
  return <App key={route} judges={route === "judges"} />;
};
