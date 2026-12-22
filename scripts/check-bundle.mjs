#!/usr/bin/env node
/**
 * Guards the Worker bundle against a failure that is silent at build time:
 * a top-level `await` inside the (circular) module graph makes esbuild emit
 * async module initialisers that deadlock, so requests hang forever.
 *
 * Run after `wrangler deploy --dry-run --outdir dist/worker` (npm run build).
 */
import { readFileSync, existsSync, statSync } from "node:fs";

const file = "dist/worker/index.js";
if (!existsSync(file)) {
  console.error(`[check-bundle] ${file} not found — run "npm run build:worker" first`);
  process.exit(1);
}
const source = readFileSync(file, "utf8");
const asyncInits = source.split("\n").filter((line) => /^  async "/.test(line));
if (asyncInits.length > 0) {
  console.error(`[check-bundle] ${asyncInits.length} module(s) use top-level await (forbidden in this bundle):`);
  for (const line of asyncInits.slice(0, 20)) console.error("  " + line.trim().slice(0, 140));
  process.exit(1);
}
const mb = statSync(file).size / 1024 / 1024;
console.log(`[check-bundle] OK — no top-level await, ${mb.toFixed(2)} MB uncompressed`);
