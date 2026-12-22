#!/usr/bin/env node
/**
 * Verifies a release exactly the way a running JB-Router does before it
 * installs one: signature, manifest structure, bundle and per-file digests.
 *
 * Usage: node scripts/release/verify.mjs [dir]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, root } from "./lib.mjs";
import { BUNDLE_FILE, MANIFEST_FILE, SIGNATURE_FILE, unpackBundle, validateManifest, verifyManifestSignature } from "../../src/lib/updater/manifest.js";

const dir = join(root, process.argv[2] || "release");
const cfg = readJson("jb.config.json");
try {
  const manifestBytes = new Uint8Array(readFileSync(join(dir, MANIFEST_FILE)));
  const { keyId } = await verifyManifestSignature(manifestBytes, readFileSync(join(dir, SIGNATURE_FILE), "utf8"), cfg.releaseKeys || []);
  const manifest = validateManifest(JSON.parse(new TextDecoder().decode(manifestBytes)), { name: cfg.name, repository: cfg.repository });
  const files = await unpackBundle(manifest, new Uint8Array(readFileSync(join(dir, BUNDLE_FILE))));
  console.log(`[verify] OK — ${manifest.name} ${manifest.tag} (${String(manifest.commit).slice(0, 7)}), signed by ${keyId}, ${files.length} files match their digests`);
} catch (error) {
  console.error(`[verify] FAILED — ${error.message}${error.code ? ` [${error.code}]` : ""}`);
  process.exit(1);
}
