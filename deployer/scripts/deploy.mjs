#!/usr/bin/env node
/**
 * Builds the Deployer's pages and deploys it with wrangler.
 *
 * Settings of one particular deployment live in deployer/wrangler.local.json
 * (git-ignored) and are merged over deployer/wrangler.jsonc, for example:
 *
 *   { "routes": [{ "pattern": "deploy.example.com", "custom_domain": true }],
 *     "workers_dev": false,
 *     "vars": { "PUBLIC_ORIGIN": "https://deploy.example.com" } }
 *
 * Usage: node deployer/scripts/deploy.mjs [--dry-run] [extra wrangler arguments]
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../scripts/release/lib.mjs";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(here, "..");
const run = (cmd, args, cwd) => {
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

// The icon font holds only the icons the pages use; rebuild it so a new icon is never missing.
run("node", [join(root, "scripts/build-icon-font.mjs"), "--scan", "deployer/web", "--out", "deployer/web/src/fonts/material-symbols-outlined.woff2"], root);
run("npx", ["vite", "build", "--config", join(here, "vite.config.js")], root);

const args = ["wrangler", "deploy", ...process.argv.slice(2)];
const localFile = join(here, "wrangler.local.json");
let config = join(here, "wrangler.jsonc");
if (existsSync(localFile)) {
  const base = parseJsonc(readFileSync(config, "utf8"));
  const local = parseJsonc(readFileSync(localFile, "utf8"));
  // Must sit next to wrangler.jsonc: wrangler resolves paths relative to the config file.
  config = join(here, "wrangler.generated.json");
  writeFileSync(config, `${JSON.stringify({ ...base, ...local, vars: { ...(base.vars || {}), ...(local.vars || {}) } }, null, 2)}\n`);
  console.log(`[deploy] using wrangler.jsonc + wrangler.local.json (${Object.keys(local).join(", ")})`);
}
run("npx", [...args, "--config", config], root);
