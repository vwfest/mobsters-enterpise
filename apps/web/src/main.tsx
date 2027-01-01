import React from "react";
import ReactDOM from "react-dom/client";
import { Root } from "./Root";
import "./styles/theme.css";
import "./styles/classic.css";
import { migratePlaySaves } from "./engine/saveVersion";

// Wipe game saves from an older contract before the app reads them.
if (typeof window !== "undefined") {
  try {
    migratePlaySaves(window.localStorage, window.location.pathname);
  } catch {
    /* storage unavailable */
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
