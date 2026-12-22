import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Ships the repository CHANGELOG.md with the dashboard (GET /changelog.md). */
function changelogAsset(): Plugin {
  const file = r("./CHANGELOG.md");
  return {
    name: "jb-changelog-asset",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "changelog.md", source: readFileSync(file, "utf8") });
    },
    configureServer(server) {
      server.middlewares.use("/changelog.md", (_req, res) => {
        res.setHeader("content-type", "text/markdown; charset=utf-8");
        res.end(readFileSync(file, "utf8"));
      });
    },
  };
}

/**
 * Dashboard SPA build. Output goes to dist/client and is served by Workers
 * Static Assets (see wrangler.jsonc → assets). `npm run dev:web` proxies the
 * API to a local `wrangler dev` so the browser only ever talks to one origin.
 */
export default defineConfig({
  root: r("./web"),
  publicDir: r("./public"),
  plugins: [
    // The dashboard sources are .js files that contain JSX.
    react({ include: /\.(js|jsx|ts|tsx)$/ }),
    tailwindcss(),
    changelogAsset(),
  ],
  esbuild: {
    loader: "jsx",
    include: /(src|web|open-sse)\/.*\.(js|jsx)$/,
    exclude: [],
  },
  optimizeDeps: {
    esbuildOptions: { loader: { ".js": "jsx" } },
  },
  resolve: {
    alias: [
      { find: /^next\/navigation$/, replacement: r("./web/shims/next-navigation.js") },
      { find: /^next\/link$/, replacement: r("./web/shims/next-link.jsx") },
      { find: /^next\/image$/, replacement: r("./web/shims/next-image.jsx") },
      { find: /^next\/dynamic$/, replacement: r("./web/shims/next-dynamic.jsx") },
      { find: /^next\/font\/google$/, replacement: r("./web/shims/next-font-google.js") },
      { find: /^next\/script$/, replacement: r("./web/shims/next-script.jsx") },
      { find: /^(node:)?os$/, replacement: r("./web/shims/node/os.js") },
      { find: /^@\//, replacement: `${r("./src")}/` },
      { find: /^open-sse\//, replacement: `${r("./open-sse")}/` },
    ],
  },
  build: {
    outDir: r("./dist/client"),
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("monaco")) return "vendor-monaco";
          if (id.includes("recharts") || id.includes("d3-") || id.includes("victory")) return "vendor-charts";
          if (id.includes("@xyflow")) return "vendor-flow";
          if (id.includes("react-dom") || id.includes("/react/") || id.includes("scheduler")) return "vendor-react";
          return "vendor";
        },
      },
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/v1": { target: "http://127.0.0.1:8787", changeOrigin: false },
      "/v1beta": { target: "http://127.0.0.1:8787", changeOrigin: false },
    },
  },
});
