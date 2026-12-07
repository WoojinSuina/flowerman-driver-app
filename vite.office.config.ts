import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// Office website: built into dist-office and served by the Cloudflare Worker (server/worker.ts).
export default defineConfig({
  root: "office",
  plugins: [react()],
  build: { outDir: "../dist-office", emptyOutDir: true },
  server: { proxy: { "/api": "http://127.0.0.1:8787" } },
});
