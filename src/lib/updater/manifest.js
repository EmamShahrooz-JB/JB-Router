/**
 * Release manifest: the signed description of one JB-Router release.
 *
 * Trust model
 * -----------
 * A release is installed only when ALL of the following hold:
 *   1. The manifest bytes carry a valid Ed25519 signature made by a key that is
 *      pinned in the *installed* build (jb.config.json → releaseKeys).
 *   2. The manifest names this project and this repository.
 *   3. The bundle's SHA-256 equals the digest inside the signed manifest, and
 *      so does every file inside it.
 * GitHub, the network and the download itself are therefore untrusted: a
 * tampered or substituted file fails one of the digests, and a forged manifest
 * fails the signature.
 */
import { base64ToBytes, gunzipLimited, sha256Hex } from "./encoding.js";
import { isValidVersion, normalizeVersion } from "./semver.js";

export const MANIFEST_FORMAT = 1;
export const MANIFEST_FILE = "jb-router-manifest.json";
export const SIGNATURE_FILE = "jb-router-manifest.json.sig";
export const BUNDLE_FILE = "jb-router-bundle.bin.gz";

export const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
export const MAX_BUNDLE_BYTES = 40 * 1024 * 1024;
export const MAX_UNPACKED_BYTES = 120 * 1024 * 1024;
export const MAX_FILES = 5000;

export class ReleaseVerificationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ReleaseVerificationError";
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new ReleaseVerificationError(code, message);
};

/**
 * @param {Uint8Array} manifestBytes exact bytes that were signed
 * @param {string|object} signatureDoc contents of the .sig file
 * @param {{id:string, publicKey:string}[]} trustedKeys pinned Ed25519 keys (raw, base64)
 * @returns {Promise<{keyId: string}>}
 */
export async function verifyManifestSignature(manifestBytes, signatureDoc, trustedKeys) {
  if (!Array.isArray(trustedKeys) || trustedKeys.length === 0) {
    fail("no_trusted_keys", "This build has no release signing key pinned, so no update can be verified");
  }
  let doc = signatureDoc;
  if (typeof doc === "string") {
    try {
      doc = JSON.parse(doc);
    } catch {
      fail("bad_signature_file", "The signature file is not valid JSON");
    }
  }
  if (!doc || doc.alg !== "Ed25519" || typeof doc.signature !== "string" || typeof doc.keyId !== "string") {
    fail("bad_signature_file", "The signature file is malformed");
  }
  const key = trustedKeys.find((k) => k.id === doc.keyId);
  if (!key) fail("unknown_key", `The release is signed with a key this build does not trust (${doc.keyId.slice(0, 40)})`);

  let ok = false;
  try {
    const publicKey = await crypto.subtle.importKey("raw", base64ToBytes(key.publicKey), { name: "Ed25519" }, false, ["verify"]);
    ok = await crypto.subtle.verify({ name: "Ed25519" }, publicKey, base64ToBytes(doc.signature), manifestBytes);
  } catch {
    ok = false;
  }
  if (!ok) fail("bad_signature", "The release signature is not valid. The release was not published by the project, or it was modified");
  return { keyId: key.id };
}

const SAFE_PATH = /^[A-Za-z0-9._\-/@+ ()[\]~]+$/;

function checkPath(path, kind) {
  if (typeof path !== "string" || !path || path.length > 400 || !SAFE_PATH.test(path)) fail("bad_manifest", `Unsafe file path in the manifest: ${String(path).slice(0, 80)}`);
  if (path.split("/").some((part) => part === ".." || part === ".")) fail("bad_manifest", "Path traversal in the manifest");
  if (kind === "asset" && !path.startsWith("/")) fail("bad_manifest", "Asset paths must start with /");
  if (kind === "module" && path.startsWith("/")) fail("bad_manifest", "Module names must be relative");
}

/**
 * Structural validation of an already signature-verified manifest.
 * @param {object} manifest
 * @param {{ name: string, repository: string }} expected
 */
export function validateManifest(manifest, expected) {
  if (!manifest || typeof manifest !== "object") fail("bad_manifest", "The manifest is not an object");
  if (manifest.format !== MANIFEST_FORMAT) fail("unsupported_format", `Manifest format ${manifest.format} is not supported by this version`);
  if (manifest.name !== expected.name) fail("wrong_project", `The manifest is for "${manifest.name}", not "${expected.name}"`);
  if (String(manifest.repository || "").toLowerCase() !== String(expected.repository || "").toLowerCase()) {
    fail("wrong_repository", "The manifest was built from a different repository");
  }
  if (!isValidVersion(manifest.version)) fail("bad_manifest", "The manifest has no valid version");
  if (manifest.tag !== `v${normalizeVersion(manifest.version)}`) fail("bad_manifest", "The tag in the manifest does not match its version");

  const worker = manifest.worker;
  if (!worker || typeof worker.mainModule !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(worker.compatibilityDate || "")) {
    fail("bad_manifest", "The manifest has no Worker configuration");
  }
  if (!Array.isArray(worker.compatibilityFlags) || worker.compatibilityFlags.some((f) => typeof f !== "string")) {
    fail("bad_manifest", "The compatibility flags are malformed");
  }

  const bundle = manifest.bundle;
  if (!bundle || bundle.file !== BUNDLE_FILE || !/^[0-9a-f]{64}$/.test(bundle.sha256 || "")) fail("bad_manifest", "The manifest has no bundle digest");
  if (!(bundle.size > 0) || bundle.size > MAX_BUNDLE_BYTES) fail("bad_manifest", "The bundle size is out of range");
  if (!(bundle.rawSize > 0) || bundle.rawSize > MAX_UNPACKED_BYTES) fail("bad_manifest", "The unpacked size is out of range");

  const files = manifest.files;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) fail("bad_manifest", "The file list is missing or too long");
  const seen = new Set();
  let cursor = 0;
  let hasMain = false;
  for (const file of files) {
    if (!file || (file.kind !== "module" && file.kind !== "asset")) fail("bad_manifest", "Unknown file kind in the manifest");
    checkPath(file.path, file.kind);
    const id = `${file.kind}:${file.path}`;
    if (seen.has(id)) fail("bad_manifest", `Duplicate file in the manifest: ${file.path}`);
    seen.add(id);
    if (!Number.isInteger(file.size) || file.size < 0 || !Number.isInteger(file.offset)) fail("bad_manifest", "File size or offset is malformed");
    if (file.offset !== cursor) fail("bad_manifest", "Files in the bundle are not contiguous");
    cursor += file.size;
    if (!/^[0-9a-f]{64}$/.test(file.sha256 || "")) fail("bad_manifest", "A file digest is malformed");
    if (typeof file.contentType !== "string" || file.contentType.length > 120) fail("bad_manifest", "A content type is malformed");
    if (file.kind === "module" && file.path === worker.mainModule) hasMain = true;
  }
  if (cursor !== bundle.rawSize) fail("bad_manifest", "The file sizes do not add up to the bundle size");
  if (!hasMain) fail("bad_manifest", "The main module is missing from the file list");

  const req = manifest.requirements;
  if (!req || !Array.isArray(req.bindings) || typeof req.migrationTag !== "string") fail("bad_manifest", "The manifest has no platform requirements");
  return manifest;
}

/**
 * Verifies the bundle against the (already trusted) manifest and returns its files.
 * @returns {Promise<{ path: string, kind: string, contentType: string, bytes: Uint8Array }[]>}
 */
export async function unpackBundle(manifest, bundleBytes) {
  if (bundleBytes.length !== manifest.bundle.size) fail("bundle_size_mismatch", "The downloaded bundle has a different size than the signed manifest says");
  const digest = await sha256Hex(bundleBytes);
  if (digest !== manifest.bundle.sha256) fail("bundle_digest_mismatch", "The downloaded bundle does not match the digest in the signed manifest");

  const raw = await gunzipLimited(bundleBytes, manifest.bundle.rawSize);
  if (raw.length !== manifest.bundle.rawSize) fail("bundle_size_mismatch", "The unpacked bundle has an unexpected size");

  const out = [];
  for (const file of manifest.files) {
    const bytes = raw.subarray(file.offset, file.offset + file.size);
    if ((await sha256Hex(bytes)) !== file.sha256) fail("file_digest_mismatch", `File does not match its signed digest: ${file.path}`);
    out.push({ path: file.path, kind: file.kind, contentType: file.contentType, bytes });
  }
  return out;
}

/** The parts of a manifest that are shown to the owner and stored in the database. */
export function summarizeManifest(manifest) {
  const changelog = manifest.changelog || {};
  const list = (value) => (Array.isArray(value) ? value.filter((x) => typeof x === "string").slice(0, 60).map((x) => x.slice(0, 500)) : []);
  const changed = manifest.changedFiles || {};
  return {
    version: normalizeVersion(manifest.version),
    tag: manifest.tag,
    commit: String(manifest.commit || "").slice(0, 40),
    builtAt: manifest.builtAt || null,
    previousVersion: manifest.previous?.version || null,
    releaseUrl: manifest.releaseUrl || null,
    bundleBytes: manifest.bundle.size,
    fileCount: manifest.files.length,
    compatibilityDate: manifest.worker.compatibilityDate,
    migrationTag: manifest.requirements.migrationTag,
    schemaVersion: manifest.requirements.schemaVersion ?? null,
    changelog: {
      summary: String(changelog.summary || "").slice(0, 1200),
      added: list(changelog.added),
      fixed: list(changelog.fixed),
      changed: list(changelog.changed),
      security: list(changelog.security),
      knownIssues: list(changelog.knownIssues),
      other: list(changelog.other),
    },
    changedFiles: {
      total: Number(changed.total) || 0,
      added: Number(changed.added) || 0,
      modified: Number(changed.modified) || 0,
      removed: Number(changed.removed) || 0,
      since: changed.since || null,
      areas: Array.isArray(changed.areas) ? changed.areas.slice(0, 30).map((a) => ({ area: String(a.area).slice(0, 60), files: Number(a.files) || 0 })) : [],
      files: Array.isArray(changed.files) ? changed.files.slice(0, 400).map((f) => ({ status: String(f.status).slice(0, 2), path: String(f.path).slice(0, 200) })) : [],
    },
  };
}
