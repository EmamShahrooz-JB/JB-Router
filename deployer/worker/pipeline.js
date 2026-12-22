/**
 * One deployment, from "is the connection still valid" to "the new version
 * answers". A run is a list of steps; every step records what really
 * happened. Nothing is reported as done before Cloudflare confirmed it, and a
 * failed step keeps Cloudflare's own message.
 *
 * A run advances in phases, each in its own Durable Object alarm:
 *
 *   build    connect, permissions, account, release, prepare, settings, worker
 *   expose   domain (workers.dev or the user's own host name)
 *   health   asks the deployed JB-Router until it answers with the right version
 *
 * Kinds: "install" (first time), "update" (newer release), "redeploy" (the
 * installed release again), "domain" (only change the address).
 */
import { planBindings } from "../../src/lib/updater/compat.js";
import { compareSemver } from "../../src/lib/updater/semver.js";
import * as api from "./cfapi.js";
import { randomId } from "./crypto.js";
import { inspectDomain } from "./domains.js";
import { fetchFiles, fetchManifest, installProfile, releaseSummary } from "./release.js";

const FULL = ["connect", "permissions", "account", "release", "prepare", "settings", "worker", "domain", "health", "done"];
export const STEPS = { install: FULL, update: FULL, redeploy: FULL, domain: ["connect", "permissions", "account", "domain", "health", "done"] };

/** Every JB-Router keeps its state in a Durable Object bound under this name. */
export const JB_ROUTER_BINDING = "ROUTER_CORE";

const HEALTH_INTERVAL_MS = 5000;
const HEALTH_ATTEMPTS = { workers_dev: 36, custom: 84 }; // 3 and 7 minutes: a new certificate takes a while

export class StepError extends Error {
  constructor(kind, message, data = null) {
    super(message);
    this.name = "StepError";
    this.kind = kind;
    this.data = data;
  }
}

class Halt extends Error {}

export function newRun(kind, params, now) {
  return {
    id: randomId(9),
    kind,
    status: "queued",
    phase: "build",
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    heartbeat: now,
    params,
    steps: STEPS[kind].map((id) => ({ id, status: "pending", detail: null, startedAt: null, endedAt: null })),
    notes: {},
    release: null,
    result: null,
    error: null,
  };
}

function describe(error, stepId) {
  const kind = error?.kind || (error?.name === "TimeoutError" ? "network" : "internal");
  return { step: stepId, kind, message: String(error?.message || error || "Unknown error").slice(0, 500), ...(error?.status ? { status: error.status } : {}), ...(error?.code ? { code: error.code } : {}), ...(error?.data ? { data: error.data } : {}) };
}

async function step(ctx, id, fn) {
  const s = ctx.run.steps.find((x) => x.id === id);
  s.status = "running";
  s.startedAt = ctx.deps.now();
  await ctx.save();
  try {
    const out = await fn(s);
    s.status = "done";
    s.endedAt = ctx.deps.now();
    if (out?.detail) s.detail = out.detail;
    await ctx.save();
    return out?.value;
  } catch (error) {
    s.status = "failed";
    s.endedAt = ctx.deps.now();
    ctx.run.error = describe(error, id);
    throw new Halt();
  }
}

/** A long random password for the first sign-in to the new JB-Router. */
export function generatePassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; // 56 characters, none that look alike
  let out = "";
  while (out.length < 20) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    for (const b of bytes) if (b < 224 && out.length < 20) out += alphabet[b % 56]; // 224 = 4 × 56: no modulo bias
  }
  return out.replace(/(.{5})(?=.)/g, "$1-");
}

function migrationsFor(profile, liveTag, exists) {
  const list = profile.migrations;
  if (!list.length) return null;
  const last = list[list.length - 1].tag;
  const strip = ({ tag: _tag, ...rest }) => rest;
  if (!exists || !liveTag) return { new_tag: last, steps: list.map(strip) };
  if (liveTag === last) return null;
  const index = list.findIndex((m) => m.tag === liveTag);
  if (index < 0) throw new StepError("incompatible", `The existing Worker is at storage migration "${liveTag}", which this release does not know`);
  return { old_tag: liveTag, new_tag: last, steps: list.slice(index + 1).map(strip) };
}

async function build(ctx) {
  const { run, accountId } = ctx;
  const p = run.params;
  const light = run.kind === "domain";

  const conn = await step(ctx, "connect", async () => {
    const c = await ctx.conn();
    const accounts = await api.listAccounts(c);
    const account = accounts.find((a) => a.id === accountId);
    if (!account) throw new StepError("permission", "The connection no longer has access to this Cloudflare account");
    run.notes.accountName = account.name;
    return { value: c, detail: { k: "connect", p: { account: account.name, via: ctx.credentialKind } } };
  });

  const scripts = await step(ctx, "permissions", async () => {
    const list = await api.listScripts(conn, accountId);
    let zone = null;
    if (p.mode === "custom") {
      zone = await api.getZone(conn, p.zoneId);
      run.notes.zoneName = zone.name;
    }
    return { value: list, detail: { k: "permissions", p: { workers: true, zone: zone ? zone.name : null } } };
  });

  const existing = scripts.find((s) => s.name === p.workerName) || null;
  let liveBindings = [];
  await step(ctx, "account", async () => {
    const subdomain = await api.getSubdomain(conn, accountId);
    run.notes.subdomain = subdomain;
    run.notes.exists = !!existing;
    if (p.mode === "workers_dev" && !subdomain) throw new StepError("no_subdomain", "This Cloudflare account has no workers.dev subdomain yet");
    const ours = ctx.config.installed && ctx.config.workerName === p.workerName;
    if (light && !existing) throw new StepError("not_found", `The Worker "${p.workerName}" does not exist in this account any more`);
    if (existing && !ours && !p.adopt) throw new StepError("name_taken", `A Worker named "${p.workerName}" already exists in this account and was not installed from here`);
    if (existing && !light) {
      // Looked at before anything is sent: an unrelated Worker is never touched.
      const live = await api.getScriptSettings(conn, accountId, p.workerName);
      if (!live.bindings.some((b) => b.type === "durable_object_namespace" && b.name === JB_ROUTER_BINDING)) {
        throw new StepError("not_jb_router", `The Worker "${p.workerName}" is not a JB-Router installation (no ${JB_ROUTER_BINDING} storage binding)`);
      }
      liveBindings = live.bindings;
    }
    return { detail: { k: "account", p: { account: run.notes.accountName, subdomain, workers: scripts.length, exists: !!existing } } };
  });
  if (light) return;

  const { manifest, files } = await step(ctx, "release", async (s) => {
    const { manifest: m, keyId } = await fetchManifest(ctx.deps.fetch, p.tag || null);
    const installed = ctx.config.installed?.version;
    if (run.kind === "update" && installed && compareSemver(m.version, installed) < 0) throw new StepError("downgrade", `The release found is v${m.version}, older than the installed v${installed}`);
    run.release = releaseSummary(m, keyId);
    s.detail = { k: "release_found", p: { version: m.version } };
    await ctx.save();
    const unpacked = await fetchFiles(ctx.deps.fetch, m);
    return { value: { manifest: m, files: unpacked.files }, detail: { k: "release", p: { version: m.version, commit: run.release.commit, key: keyId, files: unpacked.files.length, mb: +(unpacked.size / 1048576).toFixed(2) } } };
  });
  const profile = installProfile(manifest);

  const assets = [];
  const modules = [];
  manifest.files.forEach((file, index) => {
    if (file.kind === "asset") assets.push({ ...file, bytes: files[index].bytes });
    else modules.push({ name: file.path, contentType: file.contentType, bytes: files[index].bytes });
  });

  const completion = await step(ctx, "prepare", async (s) => {
    const assetManifest = {};
    for (const asset of assets) assetManifest[asset.path] = { hash: asset.assetHash, size: asset.size };
    const session = await api.createAssetsSession(conn, accountId, p.workerName, assetManifest);
    let jwt = session.jwt;
    let uploaded = 0;
    const byHash = new Map(assets.map((a) => [a.assetHash, a]));
    for (const bucket of session.buckets) {
      const batch = bucket.map((hash) => {
        const asset = byHash.get(hash);
        if (!asset) throw new StepError("cloudflare", `Cloudflare asked for a file that is not in the release (${hash})`);
        return { hash, contentType: asset.contentType, bytes: asset.bytes };
      });
      const result = await api.uploadAssetBucket(conn, accountId, session.jwt, batch);
      uploaded += batch.length;
      if (result.jwt) jwt = result.jwt;
      s.detail = { k: "assets_progress", p: { uploaded, total: assets.length } };
      await ctx.save();
    }
    if (!jwt) throw new StepError("cloudflare", "Cloudflare returned no completion token for the static files");
    return { value: jwt, detail: { k: "assets", p: { uploaded, total: assets.length, modules: modules.length } } };
  });

  const plan = await step(ctx, "settings", async () => {
    if (existing) {
      const planned = planBindings(manifest, liveBindings);
      if (planned.problems.length) throw new StepError("incompatible", planned.problems.join(". "));
      const secrets = liveBindings.filter((b) => b.type === "secret_text").length;
      return { value: { bindings: planned.bindings, password: null }, detail: { k: "settings_kept", p: { kept: liveBindings.length, secrets, added: planned.added.length } } };
    }
    const bindings = [];
    for (const b of manifest.requirements.bindings || []) {
      if (b.type === "durable_object_namespace") bindings.push({ type: b.type, name: b.name, class_name: b.className });
      else bindings.push({ type: b.type, name: b.name });
    }
    const vars = Object.entries(manifest.worker.vars || {});
    for (const [name, value] of vars) bindings.push({ type: "plain_text", name, text: String(value) });
    const password = generatePassword();
    bindings.push({ type: "secret_text", name: profile.passwordSecret, text: password });
    return { value: { bindings, password }, detail: { k: "settings_new", p: { vars: vars.length, secret: profile.passwordSecret } } };
  });

  await step(ctx, "worker", async () => {
    const migrations = migrationsFor(profile, existing?.migrationTag || null, !!existing);
    const commit = String(manifest.commit || "").slice(0, 7);
    const uploaded = await api.putScript(conn, accountId, p.workerName, {
      modules,
      metadata: {
        main_module: manifest.worker.mainModule,
        compatibility_date: manifest.worker.compatibilityDate,
        compatibility_flags: manifest.worker.compatibilityFlags,
        bindings: plan.bindings,
        ...(migrations ? { migrations } : {}),
        ...(manifest.worker.codeUpdateStrategy ? { code_update_strategy: manifest.worker.codeUpdateStrategy } : {}),
        assets: { jwt: completion, config: manifest.worker.assets?.config || {} },
        observability: profile.observability,
        annotations: { "workers/message": `JB-Router v${manifest.version} (${commit}), signed release, installed by JB-Router Deployer`.slice(0, 100), "workers/tag": `v${manifest.version}-${commit}` },
      },
    });
    // From here on the Worker exists with this release, whatever happens next.
    ctx.config.workerName = p.workerName;
    ctx.config.installed = { version: manifest.version, tag: manifest.tag, commit, at: ctx.deps.now(), runId: run.id, signedBy: run.release.signedBy };
    await ctx.saveConfig();
    if (plan.password) {
      await ctx.setReveal(plan.password);
      run.notes.hasInitialPassword = true;
    }
    if (profile.crons.length) await api.putSchedules(conn, accountId, p.workerName, profile.crons);
    run.notes.paths = { health: profile.healthPath, version: profile.versionPath };
    return { detail: { k: existing ? "worker_updated" : "worker_created", p: { name: p.workerName, startup: uploaded.startupTimeMs, crons: profile.crons.length } } };
  });
}

async function expose(ctx) {
  const { run, accountId, config } = ctx;
  const p = run.params;
  await step(ctx, "domain", async () => {
    const conn = await ctx.conn();
    const previous = config.domain || null;
    let warn = null;
    if (p.mode === "workers_dev") {
      await api.setWorkersDev(conn, accountId, p.workerName, true);
      config.mode = "workers_dev";
      config.url = `https://${p.workerName}.${run.notes.subdomain}.workers.dev`;
      config.domain = null;
      await ctx.saveConfig();
      if (previous?.id) {
        try {
          await api.detachDomain(conn, accountId, previous.id);
        } catch (error) {
          if (error.kind !== "not_found") warn = { k: "detach_failed", hostname: previous.hostname, message: error.message };
        }
      }
      return { detail: { k: "domain_workers_dev", p: { url: config.url, released: previous?.hostname || null, warn } } };
    }

    const inspection = await inspectDomain(conn, accountId, { zoneId: p.zoneId, hostname: p.hostname, workerName: p.workerName });
    if (!inspection.ok) {
      const first = inspection.checks.find((c) => c.level === "error");
      throw new StepError("domain_blocked", `The host name ${p.hostname} cannot be used (${first.id})`, { check: first });
    }
    const already = (await api.listDomains(conn, accountId, { hostname: p.hostname })).find((d) => d.hostname === p.hostname && d.service === p.workerName);
    const domain = already || (await api.attachDomain(conn, accountId, { hostname: p.hostname, service: p.workerName, zoneId: p.zoneId }));
    config.mode = "custom";
    config.url = `https://${p.hostname}`;
    config.domain = { id: domain.id, hostname: p.hostname, zoneId: p.zoneId, zoneName: inspection.zone.name };
    await ctx.saveConfig();
    // One address only: workers.dev is closed once the own domain is attached.
    await api.setWorkersDev(conn, accountId, p.workerName, false);
    if (previous?.id && previous.id !== domain.id) {
      try {
        await api.detachDomain(conn, accountId, previous.id);
      } catch (error) {
        if (error.kind !== "not_found") warn = { k: "detach_failed", hostname: previous.hostname, message: error.message };
      }
    }
    return { detail: { k: "domain_custom", p: { url: config.url, attached: !already, released: previous && previous.id !== domain.id ? previous.hostname : null, warn } } };
  });
}

async function probe(doFetch, url) {
  const started = Date.now();
  let response;
  try {
    response = await doFetch(url, { headers: { "user-agent": "JB-Router-Deployer", accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    return { ok: false, reason: error?.name === "TimeoutError" ? "timeout" : "unreachable" };
  }
  const text = (await response.text().catch(() => "")).slice(0, 2000);
  if (response.status !== 200) return { ok: false, reason: `http_${response.status}` };
  try {
    return { ok: true, ms: Date.now() - started, body: JSON.parse(text) };
  } catch {
    return { ok: false, reason: "not_json" };
  }
}

/** @returns {Promise<{ wait?: number }>} */
async function health(ctx) {
  const { run, config } = ctx;
  const s = run.steps.find((x) => x.id === "health");
  if (s.status === "pending") {
    s.status = "running";
    s.startedAt = ctx.deps.now();
    run.notes.attempts = 0;
  }
  const paths = run.notes.paths || { health: "/api/health", version: "/api/version" };
  const expected = config.installed?.version || null;
  const max = HEALTH_ATTEMPTS[config.mode] || HEALTH_ATTEMPTS.workers_dev;
  run.notes.attempts += 1;

  let reason;
  const alive = await probe(ctx.deps.fetch, `${config.url}${paths.health}`);
  if (!alive.ok) reason = alive.reason;
  else if (alive.body?.ok !== true) reason = "not_healthy";
  else {
    const version = await probe(ctx.deps.fetch, `${config.url}${paths.version}`);
    const running = version.ok ? String(version.body?.installedVersion || version.body?.currentVersion || "") : "";
    if (!version.ok) reason = version.reason;
    else if (expected && running !== expected) reason = `version_${running || "unknown"}`;
    else {
      s.status = "done";
      s.endedAt = ctx.deps.now();
      s.detail = { k: "health", p: { ms: alive.ms, version: running, attempts: run.notes.attempts, url: config.url } };
      await ctx.save();
      return {};
    }
  }
  if (run.notes.attempts >= max) {
    s.status = "failed";
    s.endedAt = ctx.deps.now();
    run.error = { step: "health", kind: "health", message: `${config.url} did not answer as expected after ${run.notes.attempts} tries (last: ${reason})`, data: { reason, url: config.url, expected } };
    throw new Halt();
  }
  s.detail = { k: "health_wait", p: { attempt: run.notes.attempts, max, reason } };
  await ctx.save();
  return { wait: HEALTH_INTERVAL_MS };
}

async function finish(ctx) {
  const { run, config } = ctx;
  await step(ctx, "done", async () => {
    config.lastDeploy = { at: ctx.deps.now(), runId: run.id, kind: run.kind };
    await ctx.saveConfig();
    return { detail: { k: "done", p: { url: config.url, version: config.installed?.version || null } } };
  });
  run.status = "succeeded";
  run.finishedAt = ctx.deps.now();
  run.result = { url: config.url, mode: config.mode, hostname: config.domain?.hostname || null, workerName: config.workerName, version: config.installed?.version || null, commit: config.installed?.commit || null, hasInitialPassword: !!run.notes.hasInitialPassword };
  await ctx.save();
}

/**
 * Runs the next phase of a run.
 * @returns {Promise<{ again: number|null }>} milliseconds until the next phase, or null when the run is over
 */
export async function advance(ctx) {
  const { run } = ctx;
  run.heartbeat = ctx.deps.now();
  try {
    if (run.status === "queued") {
      run.status = "running";
      run.startedAt = ctx.deps.now();
    }
    if (run.phase === "build") {
      await build(ctx);
      run.phase = "expose";
      await ctx.save();
      return { again: 0 };
    }
    if (run.phase === "expose") {
      await expose(ctx);
      run.phase = "health";
      await ctx.save();
      return { again: 2500 };
    }
    const result = await health(ctx);
    if (result.wait) return { again: result.wait };
    await finish(ctx);
    return { again: null };
  } catch (error) {
    if (!(error instanceof Halt)) {
      const running = run.steps.find((s) => s.status === "running");
      if (running) {
        running.status = "failed";
        running.endedAt = ctx.deps.now();
      }
      run.error = describe(error, running?.id || null);
    }
    run.status = "failed";
    run.finishedAt = ctx.deps.now();
    await ctx.save();
    return { again: null };
  }
}
