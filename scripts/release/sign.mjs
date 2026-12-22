#!/usr/bin/env node
/**
 * Signs jb-router-manifest.json with the project's Ed25519 release key.
 *
 *   RELEASE_SIGNING_KEY   private key, PKCS#8 DER in base64 (GitHub secret, never in the repo)
 *
 * The matching public key must be pinned in jb.config.json → releaseKeys;
 * otherwise no installation would accept the release, so signing is refused.
 *
 * Usage: node scripts/release/sign.mjs [dir]
 */
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, root } from "./lib.mjs";
import { MANIFEST_FILE, SIGNATURE_FILE } from "../../src/lib/updater/manifest.js";

const dir = join(root, process.argv[2] || "release");
const secret = (process.env.RELEASE_SIGNING_KEY || "").trim();
if (!secret) {
  console.error("[sign] RELEASE_SIGNING_KEY is not set");
  process.exit(1);
}

let privateKey;
try {
  privateKey = createPrivateKey({ key: Buffer.from(secret, "base64"), format: "der", type: "pkcs8" });
} catch {
  console.error("[sign] RELEASE_SIGNING_KEY is not a base64 PKCS#8 Ed25519 key");
  process.exit(1);
}
if (privateKey.asymmetricKeyType !== "ed25519") {
  console.error("[sign] the release key must be an Ed25519 key");
  process.exit(1);
}
// The raw 32-byte public key is the tail of the SPKI encoding.
const publicKey = createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
const pinned = (readJson("jb.config.json").releaseKeys || []).find((k) => k.publicKey === publicKey);
if (!pinned) {
  console.error("[sign] this key is not pinned in jb.config.json → releaseKeys; no installation would accept the release");
  process.exit(1);
}

const manifest = readFileSync(join(dir, MANIFEST_FILE));
const signature = sign(null, manifest, privateKey).toString("base64");
writeFileSync(join(dir, SIGNATURE_FILE), `${JSON.stringify({ alg: "Ed25519", keyId: pinned.id, signature }, null, 1)}\n`);
console.log(`[sign] signed ${MANIFEST_FILE} with key ${pinned.id}`);
