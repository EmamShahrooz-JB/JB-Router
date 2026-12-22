#!/usr/bin/env node
/**
 * Packs a built JB-Router into the three files of a release:
 *
 *   jb-router-bundle.bin.gz      every Worker module and static file, concatenated and gzipped
 *   jb-router-manifest.json      what is inside, with SHA-256 digests, requirements and notes
 *   (jb-router-manifest.json.sig is added by sign.mjs)
 *
 * Run after `npm run build`. Usage: node scripts/release/pack.mjs [outDir]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, relative, sep } from "node:path";
import { areaOf, assetContentType, assetHash, moduleContentType, parseChangelog, readJson, readWranglerConfig, root, sha256 } from "./lib.mjs";
import { BUNDLE_FILE, MANIFEST_FILE, MANIFEST_FORMAT, validateManifest } from "../../src/lib/updater/manifest.js";

const outDir = join(root, process.argv[2] || "release");
const pkg = readJson("package.json");
const cfg = readJson("jb.config.json");
const wrangler = readWranglerConfig();

function git(...args) {
  try {
    return execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

const workerDir = join(root, "dist/worker");
const clientDir = join(root, wrangler.assets.directory);
if (!existsSync(join(workerDir, "index.js")) || !existsSync(join(clientDir, "index.html"))) {
  console.error('[pack] build output is missing — run "npm run build" first');
  process.exit(1);
}

// The build stamps its version into the bundle; refuse to ship a stale build.
const built = readFileSync(join(root, "src/shared/constants/appInfo.gen.js"), "utf8");
if (!built.includes(`"version": "${pkg.version}"`)) {
  console.error(`[pack] the build is not v${pkg.version} — run "npm run build" again`);
  process.exit(1);
}

const entries = [];
for (const file of walk(workerDir)) {
  const name = relative(workerDir, file).split(sep).join("/");
  if (name.endsWith(".map") || name === "README.md") continue;
  entries.push({ kind: "module", path: name, contentType: moduleContentType(name), bytes: readFileSync(file) });
}
for (const file of walk(clientDir)) {
  const rel = relative(clientDir, file).split(sep).join("/");
  if (["_headers", "_redirects", ".assetsignore"].includes(rel)) {
    console.error(`[pack] ${rel} needs special handling by wrangler and is not supported by the release packer`);
    process.exit(1);
  }
  const bytes = readFileSync(file);
  entries.push({ kind: "asset", path: `/${rel}`, contentType: assetContentType(rel), bytes, assetHash: assetHash(bytes, rel) });
}

let offset = 0;
const files = entries.map((e) => {
  const record = { kind: e.kind, path: e.path, size: e.bytes.length, offset, sha256: sha256(e.bytes), contentType: e.contentType, ...(e.assetHash ? { assetHash: e.assetHash } : {}) };
  offset += e.bytes.length;
  return record;
});
const raw = Buffer.concat(entries.map((e) => e.bytes));
// mtime 0 keeps the archive reproducible for the same input.
const bundle = gzipSync(raw, { level: 9 });
bundle.writeUInt32LE(0, 4);

const commit = process.env.GITHUB_SHA || git("rev-parse", "HEAD");
const tag = `v${pkg.version}`;
const previousTag = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", `${tag}^`) || git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "HEAD^");

let changedFiles = { total: 0, added: 0, modified: 0, removed: 0, since: previousTag || null, areas: [], files: [] };
if (previousTag) {
  const diff = git("diff", "--name-status", "--no-renames", `${previousTag}..HEAD`).split("\n").filter(Boolean).map((line) => {
    const [status, ...rest] = line.split("\t");
    return { status: status[0], path: rest.join("\t") };
  });
  const areas = new Map();
  for (const f of diff) areas.set(areaOf(f.path), (areas.get(areaOf(f.path)) || 0) + 1);
  changedFiles = {
    total: diff.length,
    added: diff.filter((f) => f.status === "A").length,
    modified: diff.filter((f) => f.status === "M").length,
    removed: diff.filter((f) => f.status === "D").length,
    since: previousTag,
    areas: [...areas].map(([area, count]) => ({ area, files: count })).sort((a, b) => b.files - a.files),
    files: diff.slice(0, 400),
  };
}

const schemaVersion = Number(/export const SCHEMA_VERSION = (\d+);/.exec(readFileSync(join(root, "src/lib/db/schema.js"), "utf8"))?.[1]);
const migrations = wrangler.migrations || [];
const bindings = [
  ...(wrangler.durable_objects?.bindings || []).map((b) => ({ name: b.name, type: "durable_object_namespace", className: b.class_name })),
  ...(wrangler.assets?.binding ? [{ name: wrangler.assets.binding, type: "assets" }] : []),
  ...(wrangler.version_metadata?.binding ? [{ name: wrangler.version_metadata.binding, type: "version_metadata" }] : []),
];
const mainModule = "index.js";
const assetConfig = {};
for (const key of ["html_handling", "not_found_handling", "run_worker_first"]) if (wrangler.assets?.[key] !== undefined) assetConfig[key] = wrangler.assets[key];

const manifest = {
  format: MANIFEST_FORMAT,
  name: cfg.name,
  repository: cfg.repository,
  version: pkg.version,
  tag,
  commit,
  builtAt: process.env.JB_BUILD_TIME || new Date().toISOString(),
  releaseUrl: `${cfg.repository}/releases/tag/${tag}`,
  previous: { version: previousTag ? previousTag.replace(/^v/, "") : null },
  worker: {
    mainModule,
    compatibilityDate: wrangler.compatibility_date,
    compatibilityFlags: wrangler.compatibility_flags || [],
    gzipSize: gzipSync(entries.find((e) => e.kind === "module" && e.path === mainModule).bytes).length,
    assets: { config: assetConfig },
    vars: wrangler.vars || {},
    codeUpdateStrategy: wrangler.durable_objects?.code_update_strategy || null,
    // For a first installation (the Deployer): schedules and logging as in wrangler.jsonc.
    crons: wrangler.triggers?.crons || [],
    observability: wrangler.observability || null,
  },
  requirements: {
    bindings,
    secrets: [],
    migrationTag: migrations.length ? migrations[migrations.length - 1].tag : "",
    // Every storage migration in order, so an installer can create the classes or continue from an older tag.
    migrations,
    // What a first installation sets and where it checks that the Worker answers.
    install: { passwordSecret: "INITIAL_PASSWORD", healthPath: "/api/health", versionPath: "/api/version" },
    schemaVersion,
    minInstalledVersion: cfg.updates?.minInstalledVersion || null,
  },
  changelog: parseChangelog(readFileSync(join(root, "CHANGELOG.md"), "utf8"), pkg.version),
  changedFiles,
  bundle: { file: BUNDLE_FILE, size: bundle.length, rawSize: raw.length, sha256: sha256(bundle) },
  files,
};

validateManifest(manifest, { name: cfg.name, repository: cfg.repository });
if (!manifest.changelog.summary && !manifest.changelog.added.length && !manifest.changelog.fixed.length) {
  console.error(`[pack] CHANGELOG.md has no section for ${pkg.version}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, BUNDLE_FILE), bundle);
writeFileSync(join(outDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 1)}\n`);
console.log(`[pack] ${cfg.name} ${tag} (${commit.slice(0, 7)}): ${files.length} files, ${(raw.length / 1048576).toFixed(2)} MB → ${(bundle.length / 1048576).toFixed(2)} MB`);
console.log(`[pack] bundle sha256 ${manifest.bundle.sha256}`);
