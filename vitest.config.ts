import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("./", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${root}src/` },
      { find: /^(node:)?os$/, replacement: `${root}web/shims/node/os.js` },
      // Route handlers import the Next.js API; the Worker build maps it to these shims.
      { find: /^next\/server$/, replacement: `${root}worker/shims/next-server.ts` },
      { find: /^next\/headers$/, replacement: `${root}worker/shims/next-headers.ts` },
    ],
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.{js,ts}"],
  },
});
