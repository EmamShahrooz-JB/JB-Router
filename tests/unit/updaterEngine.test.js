import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";

const { APP_INFO } = vi.hoisted(() => ({
  APP_INFO: {
    name: "JB-Router",
    version: "1.1.0",
    commit: "abc1234",
    buildTime: "2026-12-01T00:00:00.000Z",
    repository: "https://github.com/example/JB-Router",
    releaseKeys: [],
    workerName: "jb-router",
  },
}));
vi.mock("@/shared/constants/appInfo.gen.js", () => ({ APP_INFO, default: APP_INFO }));

import { installRuntime } from "@/lib/platform/runtime.js";
import { __resetAdapterForTests, getAdapter } from "@/lib/db/driver.js";
import { listVersionHistory, parseBuildTag, planRollback, runUpdaterTick, startRollback, startUpdate, onBoot } from "@/lib/updater/engine.js";
import { getUpdateStatus, dismissUpdate } from "@/lib/updater/check.js";
import { listAudit, scrub } from "@/lib/updater/audit.js";
import { getRun, getBackup } from "@/lib/updater/store.js";
import { planBindings } from "@/lib/updater/compat.js";
import { parseDeploymentMessage } from "@/lib/updater/cloudflare.js";
import { BUNDLE_FILE, MANIFEST_FILE, SIGNATURE_FILE } from "@/lib/updater/manifest.js";
import { createFakeStorage } from "../helpers/fakeDurableStorage.js";
import { createFakeCloudflare } from "../helpers/fakeCloudflare.js";
import { makeRelease, makeSigner } from "../helpers/release.js";

const ORIGIN = "https://router.test";
const ACTOR = { actor: "owner", ip: "203.0.113.7", userAgent: "vitest" };
const SECRET_VALUE = "cf-test-token";

let signer;
let cf;
let env;
let github;
let api;
let edgeStatus;

function publish(tag, release, { signature, latest = false } = {}) {
  const files = { [MANIFEST_FILE]: release.manifestBytes, [SIGNATURE_FILE]: new TextEncoder().encode(signature ?? signer.signManifest(release.manifestBytes)), [BUNDLE_FILE]: release.bundle };
  for (const [name, bytes] of Object.entries(files)) {
    github.set(`/example/JB-Router/releases/download/${tag}/${name}`, bytes);
    if (latest) github.set(`/example/JB-Router/releases/latest/download/${name}`, bytes);
  }
}

/** The moment the Durable Object restarts on another Cloudflare version. */
function runAs(versionId, appVersion) {
  env.CF_VERSION = { id: versionId };
  APP_INFO.version = appVersion;
  // Test releases other than 1.1.0 are built from commit 0123456….
  APP_INFO.commit = appVersion === "1.1.0" ? "abc1234" : "0123456";
}

async function tickUntil(predicate, max = 12) {
  for (let i = 0; i < max; i++) {
    const delay = await runUpdaterTick();
    if (await predicate()) return;
    if (delay === null) return;
  }
}

beforeAll(() => {
  signer = makeSigner("test-key");
  APP_INFO.releaseKeys.push(...signer.trusted);
});

beforeEach(async () => {
  APP_INFO.version = "1.1.0";
  APP_INFO.commit = "abc1234";
  cf = createFakeCloudflare({ token: SECRET_VALUE });
  const live = cf.addVersion();
  cf.deploy(live.id);
  github = new Map();
  edgeStatus = 200;
  api = {
    "/api/health": () => ({ ok: true }),
    "/api/version": () => ({ installedVersion: APP_INFO.version }),
    "/api/settings": () => ({ requireLogin: true }),
    "/api/providers": () => ({ connections: [] }),
    "/api/v1/models": () => ({ object: "list", data: [] }),
    "/api/system": () => ({ storage: { schemaVersion: 3 } }),
  };
  env = { CLOUDFLARE_ACCOUNT_ID: cf.account, CLOUDFLARE_DEPLOY_TOKEN: SECRET_VALUE, ENABLE_REQUEST_LOGS: "true", INITIAL_PASSWORD: "pw-for-tests", CF_VERSION: { id: live.id } };
  __resetAdapterForTests();
  installRuntime({
    storage: createFakeStorage(),
    env,
    waitUntil: () => {},
    internalFetch: async (path) => {
      const handler = api[path];
      if (!handler) return new Response("not found", { status: 404 });
      const body = handler();
      return body instanceof Response ? body : Response.json(body);
    },
  });
  const db = await getAdapter();
  db.run(`INSERT INTO settings(id, data) VALUES(1, ?)`, [JSON.stringify({ requireLogin: true, password: "$2b$hash" })]);
  db.run(`INSERT INTO apiKeys(id, key, name, isActive, createdAt) VALUES('k1', 'sk-test', 'main', 1, '2026-01-01')`);

  vi.stubGlobal("fetch", async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.hostname === "api.cloudflare.com") return cf.handle(url.toString(), init);
    if (url.hostname === "github.com") {
      const bytes = github.get(url.pathname);
      return bytes ? new Response(bytes, { status: 200 }) : new Response("Not Found", { status: 404 });
    }
    if (url.hostname === "api.github.com") return Response.json({ ahead_by: 2, behind_by: 0, html_url: "https://github.com/example/JB-Router/compare/abc1234...main", commits: [{ sha: "1".repeat(40), commit: { message: "First\n\nbody", committer: { date: "2026-12-20T00:00:00Z" } } }, { sha: "2".repeat(40), commit: { message: "Second", committer: { date: "2026-12-21T00:00:00Z" } } }] });
    if (url.origin === ORIGIN) return url.pathname === "/" ? new Response('<!doctype html><div id="root"></div><script src="/a.js"></script>', { status: edgeStatus }) : Response.json({ ok: true }, { status: edgeStatus });
    throw new Error(`unexpected request to ${url.hostname}`);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("update detection", () => {
  it("offers a newer signed release and reports new commits on main", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }), { latest: true });
    const status = await getUpdateStatus({ force: true });
    expect(status).toMatchObject({ releaseState: "available", available: true, notify: true, signedBy: "test-key" });
    expect(status.release).toMatchObject({ version: "1.2.0", previousVersion: "1.1.0" });
    expect(status.release.changelog.fixed).toEqual(["One bug"]);
    expect(status.branch).toMatchObject({ ahead: 2, source: "api" });
    expect(status.branch.commits[0]).toMatchObject({ sha: "2222222", title: "Second" });
    expect((await listAudit()).map((e) => e.action)).toContain("update.detected");
  });

  it('"Not now" hides the dialog but installs nothing and keeps the update available', async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }), { latest: true });
    await getUpdateStatus({ force: true });
    await dismissUpdate("1.2.0", ACTOR);
    const status = await getUpdateStatus();
    expect(status.available).toBe(true);
    expect(status.notify).toBe(false);
    expect(status.dismissed.version).toBe("1.2.0");
    expect(cf.writes()).toHaveLength(0);
    expect((await listAudit())[0]).toMatchObject({ action: "update.postponed", actor: "owner", ip: "203.0.113.7" });
  });

  it("never offers a release whose signature does not verify", async () => {
    const attacker = makeSigner("test-key");
    const release = makeRelease({ version: "9.9.9" });
    publish("v9.9.9", release, { latest: true, signature: attacker.signManifest(release.manifestBytes) });
    const status = await getUpdateStatus({ force: true });
    expect(status).toMatchObject({ releaseState: "rejected", available: false, notify: false, release: null });
    expect((await listAudit()).map((e) => e.action)).toContain("update.rejected");
  });

  it("reports nothing to install when the newest release is unsigned or not newer", async () => {
    expect(await getUpdateStatus({ force: true })).toMatchObject({ releaseState: "none", available: false });
    publish("v1.1.0", makeRelease({ version: "1.1.0" }), { latest: true });
    expect(await getUpdateStatus({ force: true })).toMatchObject({ releaseState: "up_to_date", available: false });
  });
});

describe("update run", () => {
  it("downloads, verifies, backs up, publishes and verifies a signed release", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const previous = cf.activeId();
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    expect(started.status).toBe("queued");

    await runUpdaterTick();
    let run = await getRun(started.id);
    expect(run.status).toBe("verifying");
    expect(run.steps.filter((s) => s.status === "done").map((s) => s.id)).toEqual(["fetch", "verify", "compatibility", "backup", "upload", "deploy"]);

    // What was sent to Cloudflare: secrets inherited, owner values kept, strict inheritance on.
    const { metadata, modules, strict } = cf.state.lastVersionForm;
    expect(strict).toBe("strict");
    expect(modules).toEqual(["index.js"]);
    expect(metadata.main_module).toBe("index.js");
    expect(metadata.bindings).toContainEqual({ type: "inherit", name: "INITIAL_PASSWORD" });
    expect(metadata.bindings).toContainEqual({ type: "inherit", name: "CLOUDFLARE_DEPLOY_TOKEN" });
    expect(metadata.bindings).toContainEqual({ type: "plain_text", name: "ENABLE_REQUEST_LOGS", text: "true" });
    expect(metadata.bindings).toContainEqual({ type: "plain_text", name: "NEW_FLAG", text: "on" });
    expect(metadata.bindings).toContainEqual({ type: "durable_object_namespace", name: "ROUTER_CORE", class_name: "RouterCore" });
    expect(metadata.assets.config).toEqual({ not_found_handling: "single-page-application" });

    const newId = cf.activeId();
    expect(newId).not.toBe(previous);
    expect(parseDeploymentMessage(cf.state.deployments[0].annotations["workers/message"])).toEqual({ kind: "update", runId: started.id, fromVersionId: previous });
    expect(cf.state.deployments[0].code_update_strategy).toEqual({ mode: "deferred", max_delay: 30 });

    // Old code is still running: the run waits instead of judging.
    await runUpdaterTick();
    expect((await getRun(started.id)).status).toBe("verifying");

    // The new version takes over and checks itself.
    runAs(newId, "1.2.0");
    env.NEW_FLAG = "on";
    await runUpdaterTick();
    run = await getRun(started.id);
    expect(run.status).toBe("succeeded");
    expect(run.steps.every((s) => s.status === "done")).toBe(true);

    const report = run.report;
    expect(report).toMatchObject({ kind: "update", status: "succeeded", previousVersion: "1.1.0", newVersion: "1.2.0", previousCfVersion: previous, newCfVersion: newId, failure: null });
    expect(report.fixed).toEqual(["One bug"]);
    expect(report.added).toEqual(["One feature"]);
    expect(report.knownIssues).toEqual(["One known issue"]);
    expect(report.changedFiles.areas).toEqual([{ area: "Dashboard", files: 2 }]);
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
    expect(report.healthSummary).toMatchObject({ ok: true, failed: 0 });
    expect(report.healthChecks.map((c) => c.id)).toEqual(["runtime.version", "database.schema", "database.write", "data.preserved", "secrets.preserved"]);
    expect(report.serviceChecks.map((c) => c.id)).toEqual(expect.arrayContaining(["api.health", "api.version", "api.gateway", "edge.dashboard", "edge.api", "cloudflare.deployment"]));

    // A snapshot exists and holds the configuration.
    const backup = await getBackup(started.id, { withPayload: true });
    expect(backup.bookmark).toBe("bookmark-0001");
    expect(backup.payload.apiKeys).toHaveLength(1);

    const actions = (await listAudit()).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["update.approved", "update.deployed", "update.succeeded"]));

    // The deploy token never leaks into anything that is stored or shown.
    const db = await getAdapter();
    const stored = JSON.stringify([db.all(`SELECT * FROM updateRuns`), db.all(`SELECT * FROM auditLog`), db.all(`SELECT id, createdAt, bookmark, data FROM updateBackups`)]);
    expect(stored).not.toContain(SECRET_VALUE);
    expect(stored).not.toContain("pw-for-tests");
  });

  it("skips files Cloudflare already has", async () => {
    const release = makeRelease({ version: "1.2.0" });
    publish("v1.2.0", release);
    for (const file of release.manifest.files) if (file.assetHash) cf.state.knownAssets.add(file.assetHash);
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    expect((await getRun(started.id)).status).toBe("verifying");
    expect(cf.state.calls.some((c) => c.path === "/workers/assets/upload")).toBe(false);
  });

  it("refuses a tampered bundle and leaves the live version untouched", async () => {
    const release = makeRelease({ version: "1.2.0" });
    release.bundle[release.bundle.length - 12] ^= 1;
    publish("v1.2.0", release);
    const before = cf.activeId();
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.status).toBe("failed");
    expect(run.report.failure).toMatchObject({ step: "verify", code: "bundle_digest_mismatch" });
    expect(cf.writes()).toHaveLength(0);
    expect(cf.activeId()).toBe(before);
    expect((await listAudit()).map((e) => e.action)).toEqual(expect.arrayContaining(["update.verification_failed", "update.failed"]));
  });

  it("refuses a release signed with an untrusted key", async () => {
    const attacker = makeSigner("test-key");
    const release = makeRelease({ version: "1.2.0" });
    publish("v1.2.0", release, { signature: attacker.signManifest(release.manifestBytes) });
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.report.failure).toMatchObject({ step: "verify", code: "bad_signature" });
    expect(cf.writes()).toHaveLength(0);
  });

  it("refuses a genuine older release replayed under a newer tag", async () => {
    publish("v1.2.0", makeRelease({ version: "1.0.5" }));
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.report.failure).toMatchObject({ step: "verify", code: "tag_mismatch" });
    expect(cf.writes()).toHaveLength(0);
  });

  it("refuses to start for a version that is not newer, and while another run is active", async () => {
    await expect(startUpdate({ version: "1.1.0", actor: ACTOR })).rejects.toMatchObject({ code: "not_newer" });
    await expect(startUpdate({ version: "1.0.0", actor: ACTOR })).rejects.toMatchObject({ code: "not_newer" });
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    await startUpdate({ version: "1.2.0", actor: ACTOR });
    await expect(startUpdate({ version: "1.2.0", actor: ACTOR })).rejects.toMatchObject({ code: "run_in_progress" });
  });

  it("refuses to start without Cloudflare access", async () => {
    delete env.CLOUDFLARE_DEPLOY_TOKEN;
    await expect(startUpdate({ version: "1.2.0", actor: ACTOR })).rejects.toMatchObject({ code: "not_configured" });
  });

  it("stops before publishing when the release needs a Durable Object migration", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0", mutate: (m) => (m.requirements.migrationTag = "v2") }));
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.report.failure.step).toBe("compatibility");
    expect(run.report.failure.message).toMatch(/migration/);
    expect(cf.writes()).toHaveLength(0);
  });

  it("reports the exact Cloudflare error when the upload is rejected, without publishing", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    cf.failOnce("POST", "/versions", 400, "Uncaught SyntaxError: Unexpected token", 10021);
    const before = cf.activeId();
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.status).toBe("failed");
    expect(run.report.failure).toMatchObject({ step: "upload" });
    expect(run.report.failure.message).toContain("Unexpected token");
    expect(run.report.failure.message).not.toContain(SECRET_VALUE);
    expect(cf.activeId()).toBe(before);
  });

  it("returns to the previous version when the new one fails its health check", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const previous = cf.activeId();
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const broken = cf.activeId();

    runAs(broken, "1.2.0");
    api["/api/v1/models"] = () => new Response("boom", { status: 500 });
    await tickUntil(async () => (await getRun(started.id)).status === "rolling_back");
    let run = await getRun(started.id);
    expect(run.status).toBe("rolling_back");
    expect(run.healthAttempts).toBe(3);
    expect(cf.activeId()).toBe(previous);
    expect(parseDeploymentMessage(cf.state.deployments[0].annotations["workers/message"])).toMatchObject({ kind: "auto-rollback", runId: started.id });

    // The previous code is back and healthy.
    runAs(previous, "1.1.0");
    api["/api/v1/models"] = () => ({ data: [] });
    await runUpdaterTick();
    run = await getRun(started.id);
    expect(run.status).toBe("rolled_back");
    expect(run.report.failure).toMatchObject({ step: "health", code: "health_check_failed" });
    expect(run.report.failure.message).toMatch(/\/api\/v1\/models answered 500/);
    expect(run.report.rollback.health.ok).toBe(true);
    expect((await listAudit()).map((e) => e.action)).toEqual(expect.arrayContaining(["update.auto_rollback", "update.rolled_back"]));
  });

  it("returns to the previous version when stored data went missing", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const previous = cf.activeId();
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    runAs(cf.activeId(), "1.2.0");
    (await getAdapter()).run(`DELETE FROM apiKeys`);
    await tickUntil(async () => (await getRun(started.id)).status === "rolling_back");
    const run = await getRun(started.id);
    expect(run.rollback.reason).toMatch(/apiKeys lost rows \(1 → 0\)/);
    expect(cf.activeId()).toBe(previous);
  });

  it("returns to the previous version when a secret is no longer present", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    runAs(cf.activeId(), "1.2.0");
    delete env.INITIAL_PASSWORD;
    await tickUntil(async () => (await getRun(started.id)).status === "rolling_back");
    expect((await getRun(started.id)).rollback.reason).toMatch(/No longer set: INITIAL_PASSWORD/);
  });

  it("returns to the previous version when the new one never takes over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const previous = cf.activeId();
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    await runUpdaterTick();
    expect((await getRun(started.id)).status).toBe("rolling_back");
    expect(cf.activeId()).toBe(previous);
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.status).toBe("rolled_back");
    expect(run.report.failure.message).toMatch(/did not take over/);
  });

  it("recognises a rollback made by the edge watchdog", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const previous = cf.activeId();
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const broken = cf.activeId();
    cf.deploy(previous, `jb-updater:watchdog:${started.id}:${broken}`, "api");
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.status).toBe("rolled_back");
    expect(run.report.rollback.by).toBe("watchdog");
    expect(run.report.failure.code).toBe("new_version_not_healthy");
  });

  it("resumes after the Durable Object restarts", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    runAs(cf.activeId(), "1.2.0");
    await onBoot();
    await runUpdaterTick();
    expect((await getRun(started.id)).status).toBe("succeeded");
  });
});

describe("rollback", () => {
  async function installed120() {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const previous = cf.activeId();
    await onBoot(); // the running build registers itself
    const run = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const current = cf.activeId();
    runAs(current, "1.2.0");
    env.NEW_FLAG = "on";
    await runUpdaterTick();
    expect((await getRun(run.id)).status).toBe("succeeded");
    return { previous, current };
  }

  it("re-publishes the signed release with today's secrets when bindings differ", async () => {
    // 1.2.0 added a variable, so the stored 1.1.0 version has different bindings.
    publish("v1.1.0", makeRelease({ version: "1.1.0", mutate: (m) => (m.commit = "abc1234000000000000000000000000000000000") }));
    const { previous, current } = await installed120();
    const plan = await planRollback(previous);
    expect(plan).toMatchObject({ mode: "release", release: { version: "1.1.0", tag: "v1.1.0" }, legacy: false, blockers: [] });
    expect(plan.bindingChanges.map((b) => b.name)).toContain("NEW_FLAG");

    const started = await startRollback({ versionId: previous, actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const republished = cf.activeId();
    expect(republished).not.toBe(previous);
    expect(republished).not.toBe(current);
    // The owner's current values travel with the re-published version.
    expect(cf.state.lastVersionForm.metadata.bindings).toContainEqual({ type: "plain_text", name: "NEW_FLAG", text: "on" });
    expect(cf.state.lastVersionForm.metadata.bindings).toContainEqual({ type: "inherit", name: "INITIAL_PASSWORD" });

    runAs(republished, "1.1.0");
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run).toMatchObject({ kind: "rollback", status: "succeeded", fromVersion: "1.2.0", toVersion: "1.1.0" });
    expect((await listAudit()).map((e) => e.action)).toEqual(expect.arrayContaining(["rollback.approved", "rollback.deployed", "rollback.succeeded"]));
  });

  it("switches traffic straight back when nothing but the code differs", async () => {
    const first = cf.activeId();
    await onBoot();
    const second = cf.addVersion();
    cf.deploy(second.id);
    runAs(second.id, "1.1.0");
    await onBoot();

    const plan = await planRollback(first);
    expect(plan).toMatchObject({ mode: "native", requiresAcknowledgement: false, bindingChanges: [] });
    const started = await startRollback({ versionId: first, actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    expect(cf.activeId()).toBe(first);
    expect(cf.state.calls.some((c) => c.method === "POST" && c.path.endsWith("/versions"))).toBe(false);
    runAs(first, "1.1.0");
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.status).toBe("succeeded");
    expect(run.report.healthSummary.ok).toBe(true);
  });

  it("asks for an explicit acknowledgement before restoring older secrets", async () => {
    const first = cf.activeId();
    await onBoot();
    const afterSecret = cf.addVersion({ triggeredBy: "secret" });
    cf.deploy(afterSecret.id);
    runAs(afterSecret.id, "1.1.0");
    await onBoot();

    const plan = await planRollback(first);
    expect(plan).toMatchObject({ mode: "native_revert", requiresAcknowledgement: true, secretChangesSince: 1 });
    await expect(startRollback({ versionId: first, actor: ACTOR })).rejects.toMatchObject({ code: "acknowledgement_required" });
    expect(cf.writes()).toHaveLength(0);
    const started = await startRollback({ versionId: first, actor: ACTOR, origin: ORIGIN, acknowledge: true });
    await runUpdaterTick();
    expect(cf.activeId()).toBe(first);
    expect((await getRun(started.id)).plan.acknowledged).toBe(true);
  });

  it("refuses the live version, unknown versions and rollbacks across a migration", async () => {
    await expect(planRollback(cf.activeId())).rejects.toMatchObject({ code: "already_active" });
    await expect(planRollback("99999999-0000-4000-8000-000000000000")).rejects.toMatchObject({ code: "unknown_version" });
    await expect(planRollback("not-a-version")).rejects.toMatchObject({ code: "bad_version" });
    const old = cf.activeId();
    const migrated = cf.addVersion({ migrationTag: "v2" });
    cf.deploy(migrated.id);
    const plan = await planRollback(old);
    expect(plan.blockers[0]).toMatch(/migration/);
    await expect(startRollback({ versionId: old, actor: ACTOR, acknowledge: true })).rejects.toMatchObject({ code: "rollback_blocked" });
  });
});

describe("bindings and audit hygiene", () => {
  it("never changes or drops what the owner configured", () => {
    const manifest = makeRelease().manifest;
    manifest.worker.vars = { ENABLE_REQUEST_LOGS: "false", BRAND_NEW: "1" };
    const live = [
      { name: "ENABLE_REQUEST_LOGS", type: "plain_text", text: "true" },
      { name: "MY_SECRET", type: "secret_text" },
      { name: "ROUTER_CORE", type: "durable_object_namespace", className: "RouterCore" },
      { name: "ASSETS", type: "assets" },
    ];
    const plan = planBindings(manifest, live);
    expect(plan.problems).toEqual([]);
    expect(plan.bindings).toContainEqual({ type: "plain_text", name: "ENABLE_REQUEST_LOGS", text: "true" });
    expect(plan.bindings).toContainEqual({ type: "inherit", name: "MY_SECRET" });
    expect(plan.bindings).toContainEqual({ type: "plain_text", name: "BRAND_NEW", text: "1" });
    expect(plan.added.sort()).toEqual(["BRAND_NEW", "CF_VERSION"]);
  });

  it("reports a binding the release needs but the Worker lacks", () => {
    const manifest = makeRelease().manifest;
    manifest.requirements.secrets = ["REQUIRED_SECRET"];
    const plan = planBindings(manifest, [{ name: "ASSETS", type: "assets" }]);
    expect(plan.problems.join(" ")).toMatch(/ROUTER_CORE/);
    expect(plan.problems.join(" ")).toMatch(/REQUIRED_SECRET/);
  });

  it("redacts credential-looking fields before they reach the audit log", () => {
    expect(scrub({ runId: "1", token: "abc", nested: { apiKey: "k", password: "p", note: "fine" }, list: [{ authorization: "Bearer x" }] })).toEqual({
      runId: "1",
      token: "[redacted]",
      nested: { apiKey: "[redacted]", password: "[redacted]", note: "fine" },
      list: [{ authorization: "[redacted]" }],
    });
  });
});

describe("Cloudflare's changed-secrets guard (code 10220)", () => {
  it("forces the automatic rollback, because the previous version was live minutes ago", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }));
    const previous = cf.activeId();
    const started = await startUpdate({ version: "1.2.0", actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    runAs(cf.activeId(), "1.2.0");
    delete env.INITIAL_PASSWORD;
    cf.state.requireForceFor = previous;
    await tickUntil(async () => (await getRun(started.id)).status === "rolling_back");
    const run = await getRun(started.id);
    expect(run.status).toBe("rolling_back");
    expect(run.rollback.forced).toBe(true);
    expect(cf.activeId()).toBe(previous);
    expect(cf.state.calls.filter((c) => c.method === "POST" && c.path.endsWith("/deployments")).map((c) => c.query)).toEqual(["", "", "?force=true"]);
  });

  it("does not force a manual rollback the owner did not acknowledge", async () => {
    const first = cf.activeId();
    await onBoot();
    const second = cf.addVersion();
    cf.deploy(second.id);
    runAs(second.id, "1.1.0");
    await onBoot();
    cf.state.requireForceFor = first;
    const started = await startRollback({ versionId: first, actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    const run = await getRun(started.id);
    expect(run.status).toBe("failed");
    expect(run.report.failure).toMatchObject({ step: "deploy", code: "secrets_changed" });
    expect(cf.activeId()).toBe(second.id);
  });

  it("forces an acknowledged rollback to a version with older secrets", async () => {
    const first = cf.activeId();
    await onBoot();
    const afterSecret = cf.addVersion({ triggeredBy: "secret" });
    cf.deploy(afterSecret.id);
    runAs(afterSecret.id, "1.1.0");
    await onBoot();
    cf.state.requireForceFor = first;
    await startRollback({ versionId: first, actor: ACTOR, origin: ORIGIN, acknowledge: true });
    await runUpdaterTick();
    expect(cf.activeId()).toBe(first);
  });
});

describe("after an owner rollback", () => {
  it("postpones the prompt for the newer release instead of covering the rollback report", async () => {
    publish("v1.2.0", makeRelease({ version: "1.2.0" }), { latest: true });
    const first = cf.activeId();
    await onBoot();
    const second = cf.addVersion();
    cf.deploy(second.id);
    runAs(second.id, "1.1.0");
    await onBoot();
    expect((await getUpdateStatus({ force: true })).notify).toBe(true);

    await startRollback({ versionId: first, actor: ACTOR, origin: ORIGIN });
    await runUpdaterTick();
    runAs(first, "1.1.0");
    await tickUntil(async () => !(await getUpdateStatus()).activeRun);

    const status = await getUpdateStatus();
    expect(status.activeRun).toBeNull();
    expect(status.available).toBe(true);
    expect(status.notify).toBe(false);
    expect(status.dismissed).toMatchObject({ version: "1.2.0" });
  });
});

describe("versions named by the deploy script", () => {
  it("reads v<version>-<commit> tags and ignores everything else", () => {
    expect(parseBuildTag("v1.1.2-b9e7d3c")).toMatchObject({ appVersion: "1.1.2", commit: "b9e7d3c" });
    expect(parseBuildTag("v2.0.0")).toMatchObject({ appVersion: "2.0.0", commit: null });
    // Builds before 1.1.2 were never tagged, and 1.0.x has no updater: a tag must not vouch for them.
    expect(parseBuildTag("v1.0.0-abcdef1")).toBeNull();
    expect(parseBuildTag("v1.1.1-abcdef1")).toBeNull();
    expect(parseBuildTag("release-candidate")).toBeNull();
    expect(parseBuildTag(null)).toBeNull();
  });

  it("labels a tagged build this installation never ran", async () => {
    await onBoot();
    const tagged = cf.addVersion({ tag: "v1.1.2-abcdef1" });
    const untagged = cf.addVersion();
    const live = cf.addVersion();
    cf.deploy(live.id);
    runAs(live.id, "1.1.0");
    await onBoot();

    const history = await listVersionHistory();
    expect(history.versions.find((v) => v.id === tagged.id)).toMatchObject({ appVersion: "1.1.2", commit: "abcdef1", hasUpdater: true });
    expect(history.versions.find((v) => v.id === untagged.id)).toMatchObject({ appVersion: null, hasUpdater: false });

    expect(await planRollback(tagged.id)).toMatchObject({ appVersion: "1.1.2", legacy: false });
    expect(await planRollback(untagged.id)).toMatchObject({ appVersion: null, legacy: true });
  });
});
