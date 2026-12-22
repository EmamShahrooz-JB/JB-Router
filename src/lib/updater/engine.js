/**
 * Update and rollback engine.
 *
 * A run is a small state machine stored in SQLite and driven by the Durable
 * Object alarm, so it survives the object being restarted — which is exactly
 * what happens when the new version takes over half-way through:
 *
 *   queued → running ──────────────► verifying ──► succeeded
 *              │  (nothing published)    │
 *              └──► failed               ├──► rolling_back ──► rolled_back
 *                                        │                └──► rollback_failed
 *                                        └──► superseded (someone deployed manually)
 *
 * Until the "deploy" step the live Worker is untouched: a failure there leaves
 * production exactly as it was. After it, the code that is now running checks
 * itself; if a critical check fails, traffic is sent back to the version that
 * was live before, which Cloudflare still stores.
 */
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { SCHEMA_VERSION } from "@/lib/db/schema.js";
import { getRuntime } from "@/lib/platform/runtime.js";
import { audit } from "./audit.js";
import { createBackup } from "./backup.js";
import {
  activeVersionId,
  CloudflareApiError,
  createAssetsUploadSession,
  createDeployment,
  createVersion,
  deploymentMessage,
  getVersion,
  listDeployments,
  listVersions,
  parseDeploymentMessage,
  SECRETS_CHANGED_CODE,
  uploadAssetBucket,
} from "./cloudflare.js";
import { checkCompatibility } from "./compat.js";
import { getRunningBuild, getUpdaterConfig, getUpdaterReadiness } from "./config.js";
import { downloadReleaseFiles, fetchVerifiedManifest, GitHubError, verifyManifestFiles } from "./github.js";
import { runHealthChecks } from "./health.js";
import { ReleaseVerificationError, summarizeManifest, unpackBundle } from "./manifest.js";
import { compareSemver, isNewer, normalizeVersion } from "./semver.js";
import { snoozeForRollback } from "./check.js";
import { ACTIVE_STATUSES, getActiveRun, getBackup, getKnownVersion, getRun, listKnownVersions, newRunId, recordVersion, saveRun, setState } from "./store.js";

const STEP_TITLES = {
  select: "Check the selected version",
  fetch: "Download the release from GitHub",
  verify: "Verify signature and integrity",
  compatibility: "Check compatibility with this Worker",
  backup: "Back up settings and data",
  upload: "Upload the version to Cloudflare",
  deploy: "Publish the version",
  health: "Health check",
  service: "Verify service and APIs",
  report: "Write the report",
};
const RELEASE_STEPS = ["fetch", "verify", "compatibility", "backup", "upload", "deploy", "health", "service", "report"];
const NATIVE_STEPS = ["select", "backup", "deploy", "health", "service", "report"];

/** How long the new code may take to replace the old one before the change is undone. */
const TAKEOVER_TIMEOUT_MS = 4 * 60 * 1000;
const HEALTH_ATTEMPTS = 3;
const POLL_MS = 4000;
const STALE_RUN_MS = 20 * 60 * 1000;

export class UpdaterError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "UpdaterError";
    this.code = code;
    this.status = status;
  }
}

// ── Run bookkeeping ────────────────────────────────────────────────────────

function newRun(kind, stepIds, extra) {
  const now = new Date().toISOString();
  return {
    id: newRunId(),
    kind,
    status: "queued",
    startedAt: now,
    finishedAt: null,
    steps: stepIds.map((id) => ({ id, title: STEP_TITLES[id], status: "pending", startedAt: null, finishedAt: null, detail: null })),
    attempts: 0,
    ...extra,
  };
}

const step = (run, id) => run.steps.find((s) => s.id === id);

async function beginStep(run, id) {
  const s = step(run, id);
  if (!s) return;
  s.status = "running";
  s.startedAt = s.startedAt || new Date().toISOString();
  run.currentStep = id;
  await saveRun(run);
}

async function endStep(run, id, detail, status = "done") {
  const s = step(run, id);
  if (!s) return;
  s.status = status;
  s.finishedAt = new Date().toISOString();
  if (detail !== undefined) s.detail = typeof detail === "string" ? detail.slice(0, 600) : detail;
  await saveRun(run);
}

function describeError(error) {
  const code = error?.code || (error instanceof CloudflareApiError ? "cloudflare_api" : error instanceof GitHubError ? "github" : "internal");
  return { code: String(code), message: String(error?.message || error || "Unknown error").slice(0, 700), type: error?.name || "Error" };
}

function buildReport(run) {
  const finished = run.finishedAt ? Date.parse(run.finishedAt) : Date.now();
  const checks = run.health?.checks || [];
  const isService = (c) => c.id.startsWith("api.") || c.id.startsWith("edge.") || c.id.startsWith("cloudflare.");
  return {
    kind: run.kind,
    mode: run.mode || null,
    status: run.status,
    previousVersion: run.fromVersion || null,
    newVersion: run.toVersion || null,
    previousCfVersion: run.from?.cfVersionId || null,
    newCfVersion: run.to?.cfVersionId || null,
    activeAfter: run.activeAfter || null,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs: finished - Date.parse(run.startedAt),
    steps: run.steps.map((s) => ({ id: s.id, title: s.title, status: s.status, ms: s.startedAt && s.finishedAt ? Date.parse(s.finishedAt) - Date.parse(s.startedAt) : null, detail: s.detail })),
    summary: run.target?.changelog?.summary || null,
    fixed: run.target?.changelog?.fixed || [],
    added: run.target?.changelog?.added || [],
    changed: run.target?.changelog?.changed || [],
    security: run.target?.changelog?.security || [],
    knownIssues: run.target?.changelog?.knownIssues || [],
    changedFiles: run.target?.changedFiles || null,
    healthChecks: checks.filter((c) => !isService(c)),
    serviceChecks: checks.filter(isService),
    healthSummary: run.health ? { ok: run.health.ok, passed: run.health.passed, failed: run.health.failed, skipped: run.health.skipped, at: run.health.at } : null,
    backup: run.backup ? { hasBookmark: run.backup.hasBookmark, bytes: run.backup.bytes, note: run.backup.bookmarkNote || null } : null,
    preserved: run.backup ? { secretsAndVariables: run.backup.envPresent?.length ?? 0 } : null,
    failure: run.error || null,
    rollback: run.rollback || null,
    notes: run.notes || [],
  };
}

async function finish(run, status, { error = null, note = null } = {}) {
  run.status = status;
  run.finishedAt = new Date().toISOString();
  if (error) run.error = error;
  if (note) run.notes = [...(run.notes || []), note];
  for (const s of run.steps) {
    if (s.status === "running") s.status = status === "succeeded" ? "done" : "failed";
    else if (s.status === "pending" && s.id !== "report") s.status = "skipped";
  }
  const reportStep = step(run, "report");
  if (reportStep) {
    reportStep.status = "done";
    reportStep.startedAt = reportStep.startedAt || run.finishedAt;
    reportStep.finishedAt = run.finishedAt;
  }
  run.currentStep = null;
  run.report = buildReport(run);
  await saveRun(run);
  await audit({
    actor: "system",
    action: `${run.kind}.${status}`,
    target: run.toVersion ? `v${run.toVersion}` : run.to?.cfVersionId || null,
    outcome: status === "succeeded" ? "ok" : status === "rolled_back" || status === "superseded" ? "info" : "failed",
    data: { runId: run.id, from: run.fromVersion, to: run.toVersion, cfFrom: run.from?.cfVersionId, cfTo: run.to?.cfVersionId, durationMs: run.report.durationMs, cause: run.error?.message || null, health: run.report.healthSummary },
  });
  if (status === "succeeded" && run.kind === "update") await setState("check", null); // look for the next release afresh
  return run;
}

async function failStep(run, id, error, status = "failed") {
  const info = { step: id, ...describeError(error) };
  await endStep(run, id, info.message, "failed");
  return finish(run, status, { error: info });
}

export function kick(delayMs = 0) {
  try {
    const result = getRuntime().storage.setAlarm(Date.now() + Math.max(0, delayMs));
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {
    /* the periodic alarm picks the run up */
  }
}

// ── Starting a run (always an explicit, authenticated owner action) ────────

async function assertReady() {
  const config = getUpdaterConfig();
  const readiness = getUpdaterReadiness(config);
  if (!readiness.canDeploy) throw new UpdaterError("not_configured", `One-click updates are not set up: ${readiness.problems.map((p) => p.message).join(" ")}`, 409);
  const active = await getActiveRun();
  if (active) throw new UpdaterError("run_in_progress", `Another ${active.kind} is in progress (${active.id})`, 409);
  return config;
}

/**
 * @param {{ version: string, actor: object, origin?: string|null }} input
 */
export async function startUpdate({ version, actor, origin = null }) {
  const config = await assertReady();
  const wanted = normalizeVersion(version);
  if (!isNewer(wanted, APP_INFO.version)) throw new UpdaterError("not_newer", `v${wanted} is not newer than the installed v${APP_INFO.version}`);

  const run = newRun("update", RELEASE_STEPS, {
    mode: "release",
    fromVersion: APP_INFO.version,
    toVersion: wanted,
    from: { ...getRunningBuild() },
    to: { tag: `v${wanted}`, cfVersionId: null },
    origin,
    approvedBy: { actor: actor.actor, ip: actor.ip, userAgent: actor.userAgent, at: new Date().toISOString() },
    scriptName: config.scriptName,
  });
  await saveRun(run);
  await audit({ ...actor, action: "update.approved", target: `v${wanted}`, outcome: "ok", data: { runId: run.id, from: APP_INFO.version } });
  kick(0);
  return run;
}

/** Bindings whose name, type or visible value differ between two versions. */
export function diffBindings(target, live) {
  const key = (b) => `${b.type}|${b.type === "plain_text" ? b.text : ""}|${b.className || ""}`;
  const a = new Map((target.bindings || []).map((b) => [b.name, b]));
  const b = new Map((live.bindings || []).map((x) => [x.name, x]));
  const out = [];
  for (const [name, binding] of b) {
    const old = a.get(name);
    if (!old) out.push({ name, change: "missing in the selected version", type: binding.type });
    else if (key(old) !== key(binding)) out.push({ name, change: "different in the selected version", type: binding.type });
  }
  for (const [name, binding] of a) if (!b.has(name)) out.push({ name, change: "only in the selected version", type: binding.type });
  return out;
}

/**
 * Decides how a stored version can be made live again without losing the
 * owner's current secrets and variables.
 */
export async function planRollback(targetId, { config = getUpdaterConfig() } = {}) {
  const readiness = getUpdaterReadiness(config);
  if (!readiness.canDeploy) throw new UpdaterError("not_configured", `Rollback is not set up: ${readiness.problems.map((p) => p.message).join(" ")}`, 409);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(targetId))) throw new UpdaterError("bad_version", "That is not a Cloudflare version id");

  const [deployments, versions] = await Promise.all([listDeployments(config), listVersions(config, 100)]);
  const active = activeVersionId(deployments);
  if (!active) throw new UpdaterError("split_rollout", "A gradual rollout is in progress on this Worker. Finish it in the Cloudflare dashboard first", 409);
  if (active === targetId) throw new UpdaterError("already_active", "That version is already live");
  const listed = versions.find((v) => v.id === targetId);
  if (!listed) throw new UpdaterError("unknown_version", "Cloudflare no longer stores that version", 404);

  const [target, live, recorded] = await Promise.all([getVersion(config, targetId), getVersion(config, active), getKnownVersion(targetId)]);
  const known = recorded || parseBuildTag(target.tag);
  const blockers = [];
  if (target.migrationTag !== live.migrationTag) blockers.push(`A Durable Object migration happened since that version (${target.migrationTag} → ${live.migrationTag}); Cloudflare does not allow rolling back across it`);

  const bindingChanges = diffBindings(target, live);
  const between = versions.filter((v) => (v.number ?? 0) > (target.number ?? 0) && (v.number ?? 0) <= (live.number ?? 0));
  const coversRange = versions.some((v) => v.id === active);
  const secretChanges = between.filter((v) => v.triggeredBy === "secret").length;
  const secretsMayDiffer = secretChanges > 0 || !coversRange;
  const sameBindings = bindingChanges.length === 0 && !secretsMayDiffer;

  let mode = "native";
  let release = null;
  if (!sameBindings) {
    mode = "native_revert";
    // A version that matches a signed release can be re-published with today's bindings instead.
    if (known?.appVersion && compareSemver(known.appVersion, "0.0.0") !== null) {
      try {
        const { manifest } = await fetchVerifiedManifest(config, `v${normalizeVersion(known.appVersion)}`);
        const sameCommit = known.commit && String(manifest.commit || "").startsWith(known.commit);
        if (known.source === "updater" || sameCommit) {
          mode = "release";
          release = { version: normalizeVersion(manifest.version), tag: manifest.tag };
        }
      } catch {
        /* no usable signed release for that version */
      }
    }
  }

  return {
    targetId,
    targetNumber: listed.number,
    activeId: active,
    appVersion: known?.appVersion || null,
    commit: known?.commit || null,
    legacy: !known,
    mode,
    release,
    blockers,
    bindingChanges,
    secretChangesSince: secretChanges,
    explanation:
      mode === "native"
        ? "Bindings, variables and secrets are identical in both versions. Traffic is switched back to the stored version."
        : mode === "release"
          ? `Secrets or variables changed since that version. The signed release ${release.tag} is published again with the current secrets and variables, so nothing you configured is lost.`
          : "Secrets or variables changed since that version and no signed release matches it. Switching back restores that version together with the secrets and variables it had at the time.",
    requiresAcknowledgement: mode === "native_revert" || !known,
  };
}

/**
 * @param {{ versionId: string, actor: object, origin?: string|null, acknowledge?: boolean }} input
 */
export async function startRollback({ versionId, actor, origin = null, acknowledge = false }) {
  const config = await assertReady();
  const plan = await planRollback(versionId, { config });
  if (plan.blockers.length) throw new UpdaterError("rollback_blocked", plan.blockers.join(". "), 409);
  if (plan.requiresAcknowledgement && !acknowledge) {
    throw new UpdaterError("acknowledgement_required", plan.legacy ? "That version predates the updater and cannot verify itself; confirm that you understand this" : "That rollback would restore older secrets; confirm that you understand this", 409);
  }

  const common = {
    mode: plan.mode,
    fromVersion: APP_INFO.version,
    from: { ...getRunningBuild(), cfVersionId: plan.activeId },
    origin,
    approvedBy: { actor: actor.actor, ip: actor.ip, userAgent: actor.userAgent, at: new Date().toISOString() },
    scriptName: config.scriptName,
    plan: { mode: plan.mode, legacy: plan.legacy, bindingChanges: plan.bindingChanges, secretChangesSince: plan.secretChangesSince, acknowledged: Boolean(acknowledge) },
    rollbackTarget: versionId,
  };
  const run =
    plan.mode === "release"
      ? newRun("rollback", RELEASE_STEPS, { ...common, toVersion: plan.release.version, to: { tag: plan.release.tag, cfVersionId: null } })
      : newRun("rollback", NATIVE_STEPS, { ...common, toVersion: plan.appVersion, to: { cfVersionId: versionId, commit: plan.commit, legacy: plan.legacy } });
  await saveRun(run);
  await snoozeForRollback().catch(() => null);
  await audit({ ...actor, action: "rollback.approved", target: plan.appVersion ? `v${plan.appVersion}` : versionId, outcome: "ok", data: { runId: run.id, mode: plan.mode, cfTo: versionId, cfFrom: plan.activeId, acknowledged: Boolean(acknowledge) } });
  kick(0);
  return run;
}

// ── Phase 1: everything up to and including the deployment ────────────────

async function prepareRelease(run, config) {
  const allowDowngrade = run.kind === "rollback";

  await beginStep(run, "fetch");
  let files;
  try {
    files = await downloadReleaseFiles(config, run.to.tag);
  } catch (error) {
    return failStep(run, "fetch", error);
  }
  await endStep(run, "fetch", `${(files.bundleBytes.length / 1048576).toFixed(2)} MB from github.com/${config.repo} (${run.to.tag})`);

  await beginStep(run, "verify");
  let manifest;
  let unpacked;
  try {
    const verified = await verifyManifestFiles(config, files, run.to.tag);
    manifest = verified.manifest;
    if (normalizeVersion(manifest.version) !== run.toVersion) throw new ReleaseVerificationError("version_mismatch", `The release describes v${manifest.version}, not the approved v${run.toVersion}`);
    unpacked = await unpackBundle(manifest, files.bundleBytes);
    run.target = summarizeManifest(manifest);
    run.signedBy = verified.keyId;
    await endStep(run, "verify", `Ed25519 signature valid (key ${verified.keyId}); SHA-256 of the bundle and of all ${unpacked.length} files match the signed manifest`);
  } catch (error) {
    await audit({ actor: "system", action: `${run.kind}.verification_failed`, target: run.to.tag, outcome: "denied", data: { runId: run.id, reason: String(error?.message || error) } });
    return failStep(run, "verify", error);
  }
  files = null;

  await beginStep(run, "compatibility");
  let compat;
  let live;
  try {
    const deployments = await listDeployments(config);
    const active = activeVersionId(deployments);
    if (!active) throw new UpdaterError("split_rollout", "A gradual rollout is in progress on this Worker. Finish it in the Cloudflare dashboard first");
    if (run.from.cfVersionId && run.from.cfVersionId !== active) run.notes = [...(run.notes || []), `Cloudflare reports version ${active.slice(0, 8)} as live; using it as the version to return to.`];
    run.from.cfVersionId = active;
    live = await getVersion(config, active);
    compat = checkCompatibility({ manifest, live, installedVersion: APP_INFO.version, schemaVersion: SCHEMA_VERSION, allowDowngrade });
    run.compatibility = compat.checks;
    if (!compat.ok) {
      const failed = compat.checks.filter((c) => !c.ok && c.level === "error").map((c) => c.message);
      throw new UpdaterError("incompatible", failed.join(". "));
    }
    await endStep(run, "compatibility", `${compat.checks.filter((c) => c.ok).length} checks passed${compat.addedBindings.length ? `; adds ${compat.addedBindings.join(", ")}` : ""}`);
  } catch (error) {
    return failStep(run, "compatibility", error);
  }

  await beginStep(run, "backup");
  try {
    run.backup = await createBackup(run.id, { liveBindings: live.bindings });
    await endStep(run, "backup", `${run.backup.hasBookmark ? "Point-in-time bookmark recorded; " : ""}configuration snapshot ${(run.backup.bytes / 1024).toFixed(1)} KB; ${run.backup.envPresent.length} secrets and variables noted by name`);
  } catch (error) {
    return failStep(run, "backup", error);
  }

  await beginStep(run, "upload");
  try {
    const assets = [];
    const modules = [];
    manifest.files.forEach((file, index) => {
      if (file.kind === "asset") assets.push({ ...file, bytes: unpacked[index].bytes });
      else modules.push({ name: file.path, contentType: file.contentType, bytes: unpacked[index].bytes });
    });
    const assetManifest = {};
    for (const asset of assets) assetManifest[asset.path] = { hash: asset.assetHash, size: asset.size };

    const session = await createAssetsUploadSession(config, assetManifest);
    let completion = session.jwt;
    let uploaded = 0;
    const byHash = new Map(assets.map((a) => [a.assetHash, a]));
    for (const bucket of session.buckets) {
      const batch = bucket.map((hash) => {
        const asset = byHash.get(hash);
        if (!asset) throw new CloudflareApiError(`Cloudflare asked for a file that is not in the release (${hash})`);
        return { hash, contentType: asset.contentType, bytes: asset.bytes };
      });
      const result = await uploadAssetBucket(config, session.jwt, batch);
      uploaded += batch.length;
      if (result.jwt) completion = result.jwt;
      step(run, "upload").detail = `Uploading static files: ${uploaded} sent`;
      await saveRun(run);
    }
    if (!completion) throw new CloudflareApiError("Cloudflare returned no completion token for the static files");

    const version = await createVersion(config, {
      modules,
      metadata: {
        main_module: manifest.worker.mainModule,
        compatibility_date: manifest.worker.compatibilityDate,
        compatibility_flags: manifest.worker.compatibilityFlags,
        bindings: compat.bindings,
        assets: { jwt: completion, config: manifest.worker.assets?.config || {} },
        annotations: { "workers/message": `JB-Router v${run.toVersion} signed release (${run.kind} ${run.id})`.slice(0, 100) },
      },
    });
    run.to.cfVersionId = version.id;
    run.to.commit = manifest.commit;
    run.codeUpdateStrategy = manifest.worker.codeUpdateStrategy || null;
    await recordVersion({ cfVersionId: version.id, appVersion: run.toVersion, commit: String(manifest.commit || "").slice(0, 7), source: "updater", data: { tag: manifest.tag, runId: run.id, signedBy: run.signedBy } });
    await endStep(run, "upload", `Version ${version.id.slice(0, 8)} stored at Cloudflare (${uploaded} of ${assets.length} static files were new${version.startupTimeMs != null ? `, start-up ${version.startupTimeMs} ms` : ""}). Not live yet`);
  } catch (error) {
    return failStep(run, "upload", error);
  }
  unpacked = null;
  return publish(run, config);
}

async function prepareNative(run, config) {
  await beginStep(run, "select");
  let live;
  try {
    const plan = await planRollback(run.to.cfVersionId, { config });
    if (plan.blockers.length) throw new UpdaterError("rollback_blocked", plan.blockers.join(". "));
    if (plan.mode === "release") throw new UpdaterError("plan_changed", "Secrets changed after this rollback was approved. Start it again");
    if (plan.mode === "native_revert" && !run.plan?.acknowledged) throw new UpdaterError("plan_changed", "Secrets changed after this rollback was approved. Start it again");
    run.from.cfVersionId = plan.activeId;
    live = await getVersion(config, plan.activeId);
    await endStep(run, "select", `Version #${plan.targetNumber} (${run.to.cfVersionId.slice(0, 8)}) is stored at Cloudflare; ${plan.mode === "native" ? "bindings and secrets are identical" : "it carries its own older secrets (acknowledged)"}`);
  } catch (error) {
    return failStep(run, "select", error);
  }

  await beginStep(run, "backup");
  try {
    run.backup = await createBackup(run.id, { liveBindings: live.bindings });
    await endStep(run, "backup", `${run.backup.hasBookmark ? "Point-in-time bookmark recorded; " : ""}configuration snapshot ${(run.backup.bytes / 1024).toFixed(1)} KB`);
  } catch (error) {
    return failStep(run, "backup", error);
  }
  return publish(run, config);
}

async function publish(run, config) {
  await beginStep(run, "deploy");
  try {
    run.deployRequestedAt = new Date().toISOString();
    await saveRun(run);
    await createDeployment(config, {
      versionId: run.to.cfVersionId,
      message: deploymentMessage(run.kind, run.id, run.from.cfVersionId),
      codeUpdateStrategy: run.codeUpdateStrategy || { mode: "deferred", max_delay: 30 },
      // Only when the owner accepted that the stored version returns with its own older secrets.
      force: run.kind === "rollback" && run.plan?.mode === "native_revert" && run.plan?.acknowledged === true,
    });
  } catch (error) {
    // The deployment call failed, so the previous version is still live.
    if (error instanceof CloudflareApiError && error.code === SECRETS_CHANGED_CODE) {
      return failStep(run, "deploy", new UpdaterError("secrets_changed", "Cloudflare reports that secrets changed after that version was created, so it cannot be made live as it is. Nothing was changed. Start the rollback again to see the options"));
    }
    return failStep(run, "deploy", error);
  }
  run.deployedAt = new Date().toISOString();
  run.status = "verifying";
  await endStep(run, "deploy", `Cloudflare now routes 100% of traffic to version ${run.to.cfVersionId.slice(0, 8)}. Waiting for it to take over`);
  await audit({ actor: "system", action: `${run.kind}.deployed`, target: run.toVersion ? `v${run.toVersion}` : run.to.cfVersionId, outcome: "ok", data: { runId: run.id, cfTo: run.to.cfVersionId, cfFrom: run.from.cfVersionId } });

  if (run.to.legacy) {
    // The selected build has no updater: nothing running after the switch could finish this run.
    return finish(run, "succeeded", { note: "The selected version predates the built-in updater, so it cannot check itself. The dashboard verified the service from the browser instead. To move forward again, deploy a newer release with wrangler." });
  }
  return POLL_MS;
}

// ── Phase 2: the code that is now running checks itself ───────────────────

function isRunning(ref) {
  const running = getRunningBuild();
  if (ref.cfVersionId && running.cfVersionId) return running.cfVersionId === ref.cfVersionId;
  if (!ref.version) return false;
  if (running.version !== ref.version) return false;
  if (ref.commit && running.commit) return String(ref.commit).startsWith(running.commit) || running.commit.startsWith(String(ref.commit));
  return true;
}

async function undo(run, config, cause) {
  run.rollback = { reason: cause, startedAt: new Date().toISOString(), by: "updater" };
  const back = { versionId: run.from.cfVersionId, message: deploymentMessage("auto-rollback", run.id, run.to.cfVersionId), codeUpdateStrategy: { mode: "deferred", max_delay: 30 } };
  try {
    try {
      await createDeployment(config, back);
    } catch (error) {
      if (!(error instanceof CloudflareApiError) || error.code !== SECRETS_CHANGED_CODE) throw error;
      // Going back to the version that was live minutes ago, exactly as it was, is the point of an automatic rollback.
      await createDeployment(config, { ...back, force: true });
      run.rollback.forced = true;
    }
  } catch (error) {
    run.rollback.error = describeError(error).message;
    return finish(run, "rollback_failed", { error: { step: "health", code: "rollback_failed", message: `${cause}. Returning to the previous version also failed: ${run.rollback.error}. Roll back from the Cloudflare dashboard (Workers → Deployments)` } });
  }
  run.status = "rolling_back";
  run.rolledBackAt = new Date().toISOString();
  await saveRun(run);
  await audit({ actor: "system", action: `${run.kind}.auto_rollback`, target: run.from.cfVersionId, outcome: "info", data: { runId: run.id, cause } });
  return POLL_MS;
}

async function verifyPhase(run, config) {
  let deployments;
  try {
    deployments = await listDeployments(config);
  } catch (error) {
    run.verifyErrors = (run.verifyErrors || 0) + 1;
    await saveRun(run);
    if (run.verifyErrors > 15) return finish(run, "failed", { error: { step: "health", ...describeError(error) } });
    return POLL_MS * 2;
  }
  const active = activeVersionId(deployments);
  run.activeAfter = active;
  const since = Date.parse(run.rolledBackAt || run.deployedAt || run.startedAt);
  const waited = Date.now() - since;

  // Cloudflare's deployment list can lag a few seconds behind the call that
  // changed it; never read a stale list as "someone rolled this back".
  const mine = deploymentMessage(run.kind, run.id, run.from.cfVersionId);
  if (run.status === "verifying" && !deployments.some((d) => d.message === mine) && waited < 60_000) return POLL_MS;

  // ── Returning to the previous version (ours or the watchdog's doing) ─────
  if (run.status === "rolling_back" || (active === run.from.cfVersionId && active !== run.to.cfVersionId)) {
    if (run.status !== "rolling_back") {
      const marker = parseDeploymentMessage(deployments[0]?.message);
      run.rollback = {
        reason: marker?.kind === "watchdog" ? "The new version did not start. The edge watchdog sent traffic back to the previous version" : "The previous version was made live again outside the updater",
        startedAt: deployments[0]?.createdOn || new Date().toISOString(),
        by: marker?.kind === "watchdog" ? "watchdog" : "external",
      };
      run.status = "rolling_back";
      run.rolledBackAt = run.rollback.startedAt;
      await saveRun(run);
    }
    if (!isRunning({ cfVersionId: run.from.cfVersionId, version: run.fromVersion, commit: run.from.commit })) {
      if (waited < TAKEOVER_TIMEOUT_MS) return POLL_MS;
      return finish(run, "rollback_failed", { error: { step: "health", code: "previous_version_not_running", message: `${run.rollback.reason}. Cloudflare routes traffic to the previous version, but it has not taken over after ${Math.round(waited / 1000)} s` } });
    }
    await beginStep(run, "health");
    const health = await runHealthChecks({ expect: { cfVersionId: run.from.cfVersionId, version: run.fromVersion }, backup: run.backup, origin: run.origin, config });
    // run.health stays what the new version reported about itself (nothing, if it never started).
    run.rollback.health = { ok: health.ok, passed: health.passed, failed: health.failed, skipped: health.skipped, summary: health.summary };
    run.rollback.checks = health.checks;
    run.rollback.finishedAt = new Date().toISOString();
    const cause = { step: "health", code: run.rollback.by === "updater" ? "health_check_failed" : "new_version_not_healthy", message: run.rollback.reason };
    await endStep(run, "health", `Back on v${run.fromVersion}: ${health.summary}`, "failed");
    return finish(run, health.ok ? "rolled_back" : "rollback_failed", { error: cause, note: health.ok ? `The service is healthy again on the previous version (v${run.fromVersion}).` : `The previous version is live again but reports problems: ${health.summary}` });
  }

  // ── Someone published a third version in the meantime ────────────────────
  if (active !== run.to.cfVersionId) {
    return finish(run, "superseded", { note: `Another version (${active ? active.slice(0, 8) : "a split rollout"}) was published while this ${run.kind} was being verified.` });
  }

  // ── Waiting for the Durable Object to restart on the new code ────────────
  const expected = { cfVersionId: run.to.cfVersionId, version: run.toVersion, commit: run.to.commit };
  if (!isRunning(expected)) {
    if (waited < TAKEOVER_TIMEOUT_MS) {
      step(run, "deploy").detail = `Published. Waiting for the new code to take over (${Math.round(waited / 1000)} s)`;
      await saveRun(run);
      return POLL_MS;
    }
    await beginStep(run, "health");
    await endStep(run, "health", "The new version never took over", "failed");
    return undo(run, config, `The published version did not take over within ${Math.round(TAKEOVER_TIMEOUT_MS / 1000)} s`);
  }

  // ── Health and service checks, by the new code itself ────────────────────
  await beginStep(run, "health");
  run.healthAttempts = (run.healthAttempts || 0) + 1;
  const health = await runHealthChecks({ expect: expected, backup: run.backup, origin: run.origin, config });
  run.health = health;
  const core = health.checks.filter((c) => !(c.id.startsWith("api.") || c.id.startsWith("edge.") || c.id.startsWith("cloudflare.")));
  const service = health.checks.filter((c) => !core.includes(c));
  const coreOk = !core.some((c) => c.status === "failed" && c.critical);
  const serviceOk = !service.some((c) => c.status === "failed" && c.critical);

  if (!health.ok && run.healthAttempts < HEALTH_ATTEMPTS) {
    step(run, "health").detail = `Attempt ${run.healthAttempts} of ${HEALTH_ATTEMPTS} failed: ${health.summary}. Retrying`;
    await saveRun(run);
    return POLL_MS;
  }
  await endStep(run, "health", `${core.filter((c) => c.status === "passed").length} of ${core.length} checks passed${coreOk ? "" : `: ${core.filter((c) => c.status === "failed").map((c) => c.detail).join("; ")}`}`, coreOk ? "done" : "failed");
  if (coreOk) {
    await beginStep(run, "service");
    const skipped = service.filter((c) => c.status === "skipped").length;
    await endStep(run, "service", `${service.filter((c) => c.status === "passed").length} of ${service.length} checks passed${skipped ? `, ${skipped} left to the browser` : ""}${serviceOk ? "" : `: ${service.filter((c) => c.status === "failed").map((c) => c.detail).join("; ")}`}`, serviceOk ? "done" : "failed");
  }
  if (!health.ok) return undo(run, config, `Health check failed after ${HEALTH_ATTEMPTS} attempts: ${health.summary}`);

  await recordVersion({ cfVersionId: run.to.cfVersionId, appVersion: APP_INFO.version, commit: APP_INFO.commit || null, source: "updater", data: { healthyAt: health.at } });
  return finish(run, "succeeded");
}

// ── Driver ────────────────────────────────────────────────────────────────

let ticking = false;

/**
 * Advances the active run. Called from the Durable Object alarm.
 * @returns {Promise<number|null>} milliseconds until it wants to run again
 */
export async function runUpdaterTick() {
  if (ticking) return POLL_MS;
  ticking = true;
  try {
    const run = await getActiveRun();
    if (!run) return null;
    const config = getUpdaterConfig();

    if (run.status === "queued" || run.status === "running") {
      if (run.status === "running") {
        // The object was restarted in the middle of phase 1.
        if (run.to?.cfVersionId && run.deployRequestedAt) {
          const active = activeVersionId(await listDeployments(config).catch(() => []));
          if (active === run.to.cfVersionId) {
            run.status = "verifying";
            run.deployedAt = run.deployRequestedAt;
            await saveRun(run);
            return POLL_MS;
          }
        }
        if ((run.attempts || 0) >= 2 || Date.now() - Date.parse(run.startedAt) > STALE_RUN_MS) {
          const result = await finish(run, "failed", { error: { step: run.currentStep || "fetch", code: "interrupted", message: "The run was interrupted repeatedly before anything was published. The live version was not changed" } });
          return typeof result === "number" ? result : null;
        }
      }
      run.status = "running";
      run.attempts = (run.attempts || 0) + 1;
      for (const s of run.steps) if (s.status !== "done") Object.assign(s, { status: "pending", startedAt: null, finishedAt: null });
      await saveRun(run);
      const result = run.mode === "release" ? await prepareRelease(run, config) : await prepareNative(run, config);
      return typeof result === "number" ? result : null;
    }

    const result = await verifyPhase(run, config);
    return typeof result === "number" ? result : null;
  } catch (error) {
    console.error("[updater] tick failed:", error?.message || "unknown error");
    try {
      const run = await getActiveRun();
      if (run) {
        run.tickErrors = (run.tickErrors || 0) + 1;
        if (run.tickErrors <= 8) await saveRun(run);
        else if (!run.deployedAt || run.status === "rolling_back") {
          await finish(run, run.deployedAt ? "rollback_failed" : "failed", { error: { step: run.currentStep || "internal", ...describeError(error) } });
        } else {
          // Published, but the running code cannot even verify itself: go back.
          await undo(run, getUpdaterConfig(), `The updater failed repeatedly while verifying the new version: ${describeError(error).message}`);
        }
      }
    } catch {}
    return POLL_MS * 2;
  } finally {
    ticking = false;
  }
}

/** Called once when the Durable Object boots: remember this build, resume any run. */
export async function onBoot() {
  const running = getRunningBuild();
  if (running.cfVersionId) {
    await recordVersion({ cfVersionId: running.cfVersionId, appVersion: running.version, commit: running.commit, source: "observed", data: { lastBootAt: new Date().toISOString() } });
  }
  const active = await getActiveRun();
  if (active) kick(1000);
}

// ── Read models for the dashboard ─────────────────────────────────────────

/** A run as the dashboard may see it (no backup payloads, nothing secret is ever stored in a run). */
export function publicRun(run) {
  if (!run) return null;
  const { approvedBy, ...rest } = run;
  return { ...rest, active: ACTIVE_STATUSES.includes(run.status), approvedAt: approvedBy?.at || null };
}

export async function getRunForDashboard(id) {
  return publicRun(await getRun(id));
}

/**
 * `npm run deploy` tags each version it uploads as `v<version>-<commit>`, so a
 * build this installation never ran (for example one replaced seconds later by
 * a secret change) still has a name and is known to carry the updater.
 */
export function parseBuildTag(tag) {
  const match = /^v(\d+\.\d+\.\d+)(?:-([0-9a-f]{7,40}))?$/.exec(String(tag || ""));
  if (!match || !isNewer(match[1], "1.1.1")) return null;
  return { appVersion: match[1], commit: match[2] ? match[2].slice(0, 7) : null, source: "tag", healthyAt: null };
}

/** Cloudflare's stored versions joined with what this installation knows about them. */
export async function listVersionHistory() {
  const config = getUpdaterConfig();
  const readiness = getUpdaterReadiness(config);
  const running = getRunningBuild();
  const known = await listKnownVersions();
  const knownById = new Map(known.map((k) => [k.cfVersionId, k]));

  if (!readiness.canDeploy) {
    return {
      source: "local",
      note: "Cloudflare access is not configured, so only versions this installation has seen are listed and rollback is unavailable.",
      current: running,
      versions: known.map((k) => ({ id: k.cfVersionId, number: null, createdOn: k.createdAt, appVersion: k.appVersion, commit: k.commit, origin: k.source, current: k.cfVersionId === running.cfVersionId, canRollback: false })),
    };
  }

  const [deployments, versions] = await Promise.all([listDeployments(config), listVersions(config, 50)]);
  const active = activeVersionId(deployments);
  const lastDeployed = new Map();
  for (const d of deployments) for (const v of d.versions) if (!lastDeployed.has(v.versionId)) lastDeployed.set(v.versionId, d.createdOn);

  return {
    source: "cloudflare",
    current: { ...running, activeCfVersionId: active },
    versions: versions.map((v) => {
      const k = knownById.get(v.id) || parseBuildTag(v.tag);
      const isCurrent = v.id === active;
      return {
        id: v.id,
        number: v.number,
        createdOn: v.createdOn,
        lastDeployedAt: lastDeployed.get(v.id) || null,
        appVersion: k?.appVersion || null,
        commit: k?.commit || null,
        origin: k?.source === "updater" ? "updater" : v.triggeredBy === "secret" ? "secret change" : v.source || "unknown",
        healthyAt: k?.healthyAt || null,
        hasUpdater: Boolean(k),
        current: isCurrent,
        canRollback: !isCurrent,
      };
    }),
  };
}

/**
 * Puts the database back to the moment before a run (Durable Object
 * point-in-time recovery). Everything written after that moment is discarded,
 * including newer runs and audit entries, so the caller records the action
 * again once the object has restarted.
 */
export async function restoreDataBefore(runId) {
  const backup = await getBackup(runId);
  if (!backup) throw new UpdaterError("no_backup", "There is no snapshot for that run (only the newest few are kept)", 404);
  if (!backup.bookmark) throw new UpdaterError("no_bookmark", "That snapshot has no point-in-time bookmark. Use the configuration export instead", 409);
  if (await getActiveRun()) throw new UpdaterError("run_in_progress", "Wait for the current run to finish first", 409);
  const runtime = getRuntime();
  if (typeof runtime.restoreToBookmark !== "function") throw new UpdaterError("unsupported", "Point-in-time recovery is not available in this runtime", 409);
  return runtime.restoreToBookmark(backup.bookmark);
}
