#!/usr/bin/env node
/**
 * Deploys with wrangler. Settings that belong to one particular deployment
 * (a custom domain, turning workers.dev off, extra variables) do not live in
 * the repository: put them in `wrangler.local.json` next to wrangler.jsonc.
 * That file is git-ignored and merged over the public configuration here.
 *
 *   { "routes": [{ "pattern": "router.example.com", "custom_domain": true }],
 *     "workers_dev": false }
 *
 * Usage: node scripts/deploy.mjs [extra wrangler arguments]
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseJsonc, root } from "./release/lib.mjs";

const localFile = join(root, "wrangler.local.json");
const args = ["wrangler", "deploy", ...process.argv.slice(2)];

// Name the uploaded version so Version Management can label it even if this
// installation never gets to run it (see parseBuildTag in src/lib/updater/engine.js).
if (!args.includes("--tag")) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const git = spawnSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: root, encoding: "utf8" });
  const commit = git.status === 0 ? git.stdout.trim() : "";
  args.push("--tag", commit ? `v${version}-${commit}` : `v${version}`);
  if (!args.includes("--message")) args.push("--message", `JB-Router v${version}${commit ? ` (${commit})` : ""}, deployed with wrangler`);
}

if (existsSync(localFile)) {
  const base = parseJsonc(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
  const local = parseJsonc(readFileSync(localFile, "utf8"));
  const merged = { ...base, ...local, vars: { ...(base.vars || {}), ...(local.vars || {}) } };
  // Must sit next to wrangler.jsonc: wrangler resolves paths relative to the config file.
  const generated = join(root, "wrangler.generated.json");
  writeFileSync(generated, `${JSON.stringify(merged, null, 2)}\n`);
  args.push("--config", generated);
  console.log(`[deploy] using wrangler.jsonc + wrangler.local.json (${Object.keys(local).join(", ")})`);
}

const result = spawnSync("npx", args, { cwd: root, stdio: "inherit" });
process.exit(result.status ?? 1);
