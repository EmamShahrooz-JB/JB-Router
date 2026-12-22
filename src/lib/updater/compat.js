/**
 * Pre-flight: can this release be published onto this Worker through the
 * Workers versions API, without touching anything the owner configured?
 */
import { isNewer, compareSemver } from "./semver.js";
import { MANIFEST_FORMAT } from "./manifest.js";

/** Cloudflare limits (compressed Worker size; files in one version). */
const WORKER_GZIP_LIMIT_PAID = 10 * 1024 * 1024;
const WORKER_GZIP_LIMIT_FREE = 3 * 1024 * 1024;
const ASSET_FILE_LIMIT = 25 * 1024 * 1024;
const ASSET_COUNT_LIMIT = 20_000;

const AUTO_BINDINGS = new Set(["assets", "version_metadata"]);

/**
 * Builds the binding list for the new version. Everything the live Worker has
 * is carried over: secrets are inherited (their values never leave Cloudflare),
 * the rest is re-declared with its current value. A release can add a binding
 * it needs, but can never change or remove an existing one.
 */
export function planBindings(manifest, liveBindings) {
  const out = [];
  const problems = [];
  const added = [];
  const have = new Map(liveBindings.map((b) => [b.name, b]));

  for (const binding of liveBindings) {
    if (binding.type === "plain_text") out.push({ type: "plain_text", name: binding.name, text: String(binding.text ?? "") });
    else if (binding.type === "assets") out.push({ type: "assets", name: binding.name });
    else if (binding.type === "version_metadata") out.push({ type: "version_metadata", name: binding.name });
    else if (binding.type === "durable_object_namespace" && binding.className) out.push({ type: "durable_object_namespace", name: binding.name, class_name: binding.className });
    else out.push({ type: "inherit", name: binding.name });
  }

  for (const need of manifest.requirements.bindings || []) {
    const live = have.get(need.name);
    if (live) {
      if (live.type !== need.type) problems.push(`Binding ${need.name} is a ${live.type} on this Worker, but the release needs a ${need.type}`);
      else if (need.type === "durable_object_namespace" && need.className && live.className !== need.className) problems.push(`Durable Object binding ${need.name} points at ${live.className}, the release needs ${need.className}`);
      continue;
    }
    if (AUTO_BINDINGS.has(need.type)) {
      out.push({ type: need.type, name: need.name });
      added.push(need.name);
    } else {
      problems.push(`The release needs the ${need.type} binding ${need.name}, which this Worker does not have`);
    }
  }

  for (const [name, value] of Object.entries(manifest.worker.vars || {})) {
    if (have.has(name)) continue; // the owner's value always wins
    out.push({ type: "plain_text", name, text: String(value) });
    added.push(name);
  }

  for (const name of manifest.requirements.secrets || []) {
    if (!have.has(name)) problems.push(`The release needs the secret ${name}. Set it with "wrangler secret put ${name}" first`);
  }
  return { bindings: out, problems, added };
}

/**
 * @param {{ manifest: object, live: object, installedVersion: string, schemaVersion: number, allowDowngrade?: boolean, today?: string }} input
 */
export function checkCompatibility({ manifest, live, installedVersion, schemaVersion, allowDowngrade = false, today = new Date().toISOString().slice(0, 10) }) {
  const checks = [];
  const add = (id, ok, message, level = "error") => checks.push({ id, ok, level: ok ? "ok" : level, message });

  add("format", manifest.format === MANIFEST_FORMAT, `Manifest format ${manifest.format}`);

  const order = compareSemver(manifest.version, installedVersion);
  if (allowDowngrade) add("version", order !== null, `Installing v${manifest.version} over v${installedVersion} (rollback)`);
  else add("version", isNewer(manifest.version, installedVersion), order === 0 ? `v${manifest.version} is already installed` : order === -1 ? `v${manifest.version} is older than the installed v${installedVersion}. Older versions are installed through a rollback, never as an update` : `v${manifest.version} is newer than v${installedVersion}`);

  const minimum = manifest.requirements.minInstalledVersion;
  if (minimum && !allowDowngrade) {
    add("upgrade_path", compareSemver(installedVersion, minimum) !== -1, `This release can be installed from v${minimum} or later`);
  }

  const tag = manifest.requirements.migrationTag;
  add(
    "durable_object_migration",
    live.migrationTag === tag,
    live.migrationTag === tag
      ? `Durable Object migration tag matches (${tag})`
      : `The release needs Durable Object migration "${tag}", this Worker is at "${live.migrationTag}". Migrations cannot be applied through the versions API: deploy this release once with "npm run deploy"`,
  );

  const date = manifest.worker.compatibilityDate;
  add("compatibility_date", date <= today, date <= today ? `Compatibility date ${date}` : `Compatibility date ${date} is in the future`);
  if (live.compatibilityDate && date < live.compatibilityDate && !allowDowngrade) {
    add("compatibility_date_order", false, `The release was built for ${date}, the Worker already runs ${live.compatibilityDate}`, "warning");
  }
  add("compatibility_flags", manifest.worker.compatibilityFlags.includes("nodejs_compat"), `Compatibility flags: ${manifest.worker.compatibilityFlags.join(", ") || "none"}`);

  const gzip = Number(manifest.worker.gzipSize) || 0;
  add("worker_size", gzip > 0 && gzip <= WORKER_GZIP_LIMIT_PAID, `Worker script is ${(gzip / 1048576).toFixed(2)} MB compressed (Cloudflare limit: 3 MB free plan, 10 MB paid)`);
  if (gzip > WORKER_GZIP_LIMIT_FREE && gzip <= WORKER_GZIP_LIMIT_PAID) add("worker_size_free_plan", false, "The script is larger than the Workers Free plan allows", "warning");

  const assets = manifest.files.filter((f) => f.kind === "asset");
  const biggest = assets.reduce((n, f) => Math.max(n, f.size), 0);
  add("assets", assets.length > 0 && assets.length <= ASSET_COUNT_LIMIT && biggest <= ASSET_FILE_LIMIT, `${assets.length} static files, largest ${(biggest / 1048576).toFixed(2)} MB`);
  add("asset_hashes", assets.every((f) => /^[0-9a-f]{32}$/.test(f.assetHash || "")), "Every static file has an upload hash");

  const releaseSchema = Number(manifest.requirements.schemaVersion);
  if (Number.isFinite(releaseSchema) && !allowDowngrade) {
    add("database_schema", releaseSchema >= schemaVersion, releaseSchema >= schemaVersion ? `Database schema v${releaseSchema} (installed: v${schemaVersion}); schema changes are additive` : `The release uses database schema v${releaseSchema}, older than the installed v${schemaVersion}`);
  }

  const plan = planBindings(manifest, live.bindings || []);
  add(
    "bindings",
    plan.problems.length === 0,
    plan.problems.length ? plan.problems.join(". ") : `${(live.bindings || []).length} existing bindings carried over unchanged${plan.added.length ? `, ${plan.added.length} added (${plan.added.join(", ")})` : ""}`,
  );

  const handlers = live.handlers || [];
  if (handlers.length) add("handlers", true, `Live handlers: ${handlers.join(", ")}`);

  return { ok: checks.every((c) => c.ok || c.level === "warning"), checks, bindings: plan.bindings, addedBindings: plan.added };
}
