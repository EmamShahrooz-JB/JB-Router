/**
 * Finds, downloads and verifies a JB-Router release.
 *
 * The source is the official GitHub repository named in jb.config.json. What
 * is fetched is not trusted: a release is used only after the Ed25519
 * signature over its manifest was checked against the key pinned in
 * jb.config.json, and the SHA-256 of the bundle and of every file in it match
 * that manifest. The same code verifies updates inside JB-Router itself.
 */
import project from "../../jb.config.json";
import { readBodyLimited } from "../../src/lib/updater/encoding.js";
import { BUNDLE_FILE, MANIFEST_FILE, MAX_BUNDLE_BYTES, MAX_MANIFEST_BYTES, ReleaseVerificationError, SIGNATURE_FILE, unpackBundle, validateManifest, verifyManifestSignature } from "../../src/lib/updater/manifest.js";

export const PROJECT = {
  name: project.name,
  repository: project.repository,
  repo: new URL(project.repository).pathname.replace(/^\/|\/$/g, ""),
  keys: project.releaseKeys,
};

export class ReleaseError extends Error {
  constructor(message, kind = "github") {
    super(message);
    this.name = "ReleaseError";
    this.kind = kind;
  }
}

async function download(doFetch, url, limit, what) {
  let response;
  try {
    response = await doFetch(url, { headers: { "user-agent": "JB-Router-Deployer" }, redirect: "follow", signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new ReleaseError(`Could not download ${what} from GitHub (${error?.name === "TimeoutError" ? "timeout" : "network error"})`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ReleaseError(response.status === 404 ? `${what} is not part of this release` : `GitHub answered ${response.status} for ${what}`);
  }
  try {
    return await readBodyLimited(response, limit);
  } catch (error) {
    throw new ReleaseError(`${what}: ${error.message}`);
  }
}

function assetUrl(tag, file) {
  const base = `https://github.com/${PROJECT.repo}/releases`;
  return tag ? `${base}/download/${encodeURIComponent(tag)}/${file}` : `${base}/latest/download/${file}`;
}

/**
 * Downloads and verifies the manifest of a release.
 * @param {typeof fetch} doFetch
 * @param {string|null} tag "v1.2.1", or null for the latest stable release
 */
export async function fetchManifest(doFetch, tag = null) {
  const manifestBytes = await download(doFetch, assetUrl(tag, MANIFEST_FILE), MAX_MANIFEST_BYTES, "the release manifest");
  const signature = new TextDecoder().decode(await download(doFetch, assetUrl(tag, SIGNATURE_FILE), 16 * 1024, "the release signature"));
  try {
    const { keyId } = await verifyManifestSignature(manifestBytes, signature, PROJECT.keys);
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
    validateManifest(manifest, { name: PROJECT.name, repository: PROJECT.repository });
    if (tag && manifest.tag !== tag) throw new ReleaseVerificationError("tag_mismatch", `The manifest published under ${tag} describes ${manifest.tag}`);
    return { manifest, keyId };
  } catch (error) {
    if (error instanceof ReleaseVerificationError) throw new ReleaseError(error.message, "verification");
    throw new ReleaseError("The signed manifest is not valid JSON", "verification");
  }
}

/** Downloads the bundle and checks every file in it against the verified manifest. */
export async function fetchFiles(doFetch, manifest) {
  const bytes = await download(doFetch, assetUrl(manifest.tag, BUNDLE_FILE), Math.min(MAX_BUNDLE_BYTES, manifest.bundle.size), "the release bundle");
  try {
    return { files: await unpackBundle(manifest, bytes), size: bytes.length };
  } catch (error) {
    throw new ReleaseError(error.message, "verification");
  }
}

export function releaseSummary(manifest, keyId) {
  return {
    version: manifest.version,
    tag: manifest.tag,
    commit: String(manifest.commit || "").slice(0, 7),
    builtAt: manifest.builtAt || null,
    releaseUrl: manifest.releaseUrl || `${PROJECT.repository}/releases/tag/${manifest.tag}`,
    signedBy: keyId,
    files: manifest.files.length,
    size: manifest.bundle.size,
    summary: String(manifest.changelog?.summary || "").slice(0, 300),
  };
}

/**
 * What a first installation needs beyond the files. Newer manifests carry it
 * (see scripts/release/pack.mjs). Releases up to 1.2.1 were packed before the
 * Deployer existed; for those, the values are the ones every such release was
 * built with (wrangler.jsonc at that time).
 */
export function installProfile(manifest) {
  const req = manifest.requirements || {};
  const classes = (req.bindings || []).filter((b) => b.type === "durable_object_namespace" && b.className).map((b) => b.className);
  return {
    migrations: Array.isArray(req.migrations) && req.migrations.length ? req.migrations : req.migrationTag ? [{ tag: req.migrationTag, new_sqlite_classes: classes }] : [],
    crons: Array.isArray(manifest.worker.crons) ? manifest.worker.crons : ["*/15 * * * *"],
    observability: manifest.worker.observability || { enabled: true, head_sampling_rate: 1 },
    passwordSecret: req.install?.passwordSecret || "INITIAL_PASSWORD",
    healthPath: req.install?.healthPath || "/api/health",
    versionPath: req.install?.versionPath || "/api/version",
  };
}
