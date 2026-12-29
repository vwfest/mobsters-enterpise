import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function localApiFallbackPlugin(): Plugin {
  const attach = (middlewares: {
    use: (
      fn: (
        req: { url?: string; method?: string },
        res: { statusCode: number; setHeader: (k: string, v: string) => void; end: (b: string) => void },
        next: () => void
      ) => void
    ) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const path = (req.url ?? "").split("?")[0];
      if (path !== "/api/presence" && path !== "/api/attacks") {
        next();
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store, max-age=0");
      if (req.method === "POST") {
        res.end(JSON.stringify({ configured: false, mode: "local", synced: false }));
        return;
      }
      const key = path === "/api/presence" ? "players" : "attacks";
      res.end(JSON.stringify({ configured: false, mode: "local", [key]: [] }));
    });
  };

  return {
    name: "local-api-fallback",
    configureServer(server) {
      attach(server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [react(), localApiFallbackPlugin()],
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
