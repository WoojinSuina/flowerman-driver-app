// Builds one self-contained HTML file (practice demo for the browser).
import { build } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
await build({
  configFile: false, root: process.cwd(), base: "./", plugins: [react()], logLevel: "warn",
  build: { outDir: "dist-demo", emptyOutDir: true, modulePreload: false, cssCodeSplit: false, assetsInlineLimit: 1e9,
    rollupOptions: { output: { inlineDynamicImports: true } } },
});
const dir = "dist-demo";
let html = fs.readFileSync(dir + "/index.html", "utf8");
const assets = fs.readdirSync(dir + "/assets");
if (assets.filter((a) => a.endsWith(".js")).length !== 1) throw new Error("expected one JS file: " + assets);
const js = fs.readFileSync(dir + "/assets/" + assets.find((a) => a.endsWith(".js")), "utf8");
const css = fs.readFileSync(dir + "/assets/" + assets.find((a) => a.endsWith(".css")), "utf8");
html = html.replace(/<script[^>]*src="[^"]+"><\/script>/, "").replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}</style>`);
html = html.replace("</body>", () => `<script type="module">${js.replace(/<\/script/g, "<\\/script")}</script>\n</body>`);
// Real routes for practice are added only when building the private practice page (PRACTICE_JSON); they are never in the repo.
if (process.env.PRACTICE_JSON) {
  const data = fs.readFileSync(process.env.PRACTICE_JSON, "utf8");
  JSON.parse(data);
  html = html.replace("<script type=\"module\">", () => `<script>window.__practiceRoutes=${data.replace(/</g, "\\u003c")};</script>\n<script type="module">`);
}
fs.writeFileSync(process.argv[2] || "demo.html", html);
console.log("wrote", (html.length / 1024).toFixed(0), "KB");
