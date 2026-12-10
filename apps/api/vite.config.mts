import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

const persistPath = process.env.OTTER_CF_PERSIST_PATH;

export default defineConfig({
  publicDir: "../web/dist",
  plugins: [cloudflare(persistPath ? { persistState: { path: persistPath } } : undefined)],
});
