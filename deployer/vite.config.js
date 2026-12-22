import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

const r = (p) => fileURLToPath(new URL(p, import.meta.url));

/**
 * The Deployer's pages. Output goes to deployer/dist/client and is served by
 * Workers Static Assets (deployer/wrangler.jsonc). The brand artwork is shared
 * with the dashboard through the "@/…" alias, so the logo cannot drift.
 */
export default defineConfig({
  root: r("./web"),
  publicDir: r("./web/public"),
  plugins: [react({ include: /\.(js|jsx)$/ }), tailwindcss()],
  esbuild: { loader: "jsx", include: /(src|web)\/.*\.(js|jsx)$/, exclude: [] },
  resolve: { alias: [{ find: /^@\//, replacement: `${r("../src")}/` }] },
  build: { outDir: r("./dist/client"), emptyOutDir: true, sourcemap: false, target: "es2022" },
  server: { proxy: { "/api": { target: process.env.DEPLOYER_API || "http://127.0.0.1:8787", changeOrigin: true } } },
});
