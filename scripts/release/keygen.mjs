#!/usr/bin/env node
/**
 * Creates an Ed25519 release signing key pair.
 *
 * Prints the public entry for jb.config.json → releaseKeys and, once, the
 * private key for the RELEASE_SIGNING_KEY GitHub secret. Nothing is written to
 * disk. Keep the private key out of the repository, issues and chat logs.
 *
 * Usage: node scripts/release/keygen.mjs [key-id]
 */
import { generateKeyPairSync } from "node:crypto";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const id = process.argv[2] || `release-${new Date().toISOString().slice(0, 7)}`;
const entry = { id, publicKey: publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64") };
console.log("Public key — add to jb.config.json → releaseKeys:");
console.log(JSON.stringify(entry));
console.log("\nPrivate key — store as the RELEASE_SIGNING_KEY secret, then discard:");
console.log(privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"));
