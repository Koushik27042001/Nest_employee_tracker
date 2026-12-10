import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";

const envDir = fileURLToPath(new URL("../../", import.meta.url));
const publicDir = fileURLToPath(new URL("../../assets/", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, ["API_PROXY_TARGET", "PORT"]);
  const target = env.API_PROXY_TARGET || `http://127.0.0.1:${env.PORT || "4000"}`;
  const proxy: Record<string, ProxyOptions> = {
    "/api/v1": {
      target,
      changeOrigin: true,
      configure(server) {
        server.on("error", (_error, _request, response) => {
          if (!("writeHead" in response) || response.headersSent || response.destroyed) return;
          response.writeHead(503, { "Content-Type": "application/json" });
          response.end(JSON.stringify({
            error: { code: "NOT_READY", message: "The workforce API is unavailable. Try again in a moment." },
          }));
        });
      },
    },
  };
  return { plugins: [react()], envDir, publicDir, server: { proxy }, preview: { proxy } };
});
