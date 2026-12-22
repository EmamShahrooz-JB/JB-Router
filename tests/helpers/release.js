/** Builds signed test releases the same way scripts/release/pack.mjs and sign.mjs do. */
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { BUNDLE_FILE, MANIFEST_FORMAT } from "@/lib/updater/manifest.js";

const sha = (b) => createHash("sha256").update(b).digest("hex");
export const EXPECTED = { name: "JB-Router", repository: "https://github.com/example/JB-Router" };

export function makeRelease({ version = "1.2.0", mutate } = {}) {
  const parts = [
    { kind: "module", path: "index.js", contentType: "application/javascript+module", bytes: Buffer.from("export default { fetch() { return new Response('ok'); } };") },
    { kind: "asset", path: "/index.html", contentType: "text/html; charset=utf-8", bytes: Buffer.from("<!doctype html><div id=\"root\"></div>"), assetHash: "a".repeat(32) },
    { kind: "asset", path: "/assets/app.js", contentType: "text/javascript; charset=utf-8", bytes: Buffer.from("console.log('app')"), assetHash: "b".repeat(32) },
  ];
  let offset = 0;
  const files = parts.map((p) => {
    const f = { kind: p.kind, path: p.path, size: p.bytes.length, offset, sha256: sha(p.bytes), contentType: p.contentType, ...(p.assetHash ? { assetHash: p.assetHash } : {}) };
    offset += p.bytes.length;
    return f;
  });
  const raw = Buffer.concat(parts.map((p) => p.bytes));
  const bundle = gzipSync(raw);
  const manifest = {
    format: MANIFEST_FORMAT,
    name: EXPECTED.name,
    repository: EXPECTED.repository,
    version,
    tag: `v${version}`,
    commit: "0123456789abcdef0123456789abcdef01234567",
    builtAt: "2026-12-22T10:00:00.000Z",
    releaseUrl: `${EXPECTED.repository}/releases/tag/v${version}`,
    previous: { version: "1.1.0" },
    worker: { mainModule: "index.js", compatibilityDate: "2026-11-01", compatibilityFlags: ["nodejs_compat"], gzipSize: 1024, assets: { config: { not_found_handling: "single-page-application" } }, vars: { NEW_FLAG: "on" }, codeUpdateStrategy: { mode: "deferred", max_delay: 30 } },
    requirements: { bindings: [{ name: "ROUTER_CORE", type: "durable_object_namespace", className: "RouterCore" }, { name: "ASSETS", type: "assets" }, { name: "CF_VERSION", type: "version_metadata" }], secrets: [], migrationTag: "v1", schemaVersion: 3, minInstalledVersion: null },
    changelog: { summary: "Test release.", added: ["One feature"], fixed: ["One bug"], changed: [], security: [], knownIssues: ["One known issue"], other: [] },
    changedFiles: { total: 2, added: 1, modified: 1, removed: 0, since: "v1.1.0", areas: [{ area: "Dashboard", files: 2 }], files: [{ status: "M", path: "web/App.jsx" }] },
    bundle: { file: BUNDLE_FILE, size: bundle.length, rawSize: raw.length, sha256: sha(bundle) },
    files,
  };
  if (mutate) mutate(manifest);
  return { manifest, manifestBytes: new Uint8Array(Buffer.from(JSON.stringify(manifest))), bundle: new Uint8Array(bundle) };
}

export function makeSigner(id = "test-key") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const trusted = [{ id, publicKey: publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64") }];
  const signManifest = (bytes, keyId = id) => JSON.stringify({ alg: "Ed25519", keyId, signature: sign(null, Buffer.from(bytes), privateKey).toString("base64") });
  return { trusted, signManifest };
}

