import { beforeEach, describe, expect, it } from "vitest";
import { loadKeys, seal } from "../../../deployer/worker/crypto.js";
import { Fail, TenantCore } from "../../../deployer/worker/tenant.js";
import { createFakeKv } from "../../helpers/fakeKvStorage.js";

const ACCOUNT = "a".repeat(32);
const OTHER = "b".repeat(32);
const ZONE = "c".repeat(32);
const TOKEN = "cfut_secret-token-value-0123456789";
const env = { DEPLOYER_MASTER_KEY: Buffer.alloc(32, 7).toString("base64") };

const cfJson = (result, status = 200) => new Response(JSON.stringify({ success: status < 400, result, errors: status < 400 ? [] : [{ code: 10000, message: "Authentication error" }] }), { status, headers: { "content-type": "application/json" } });

async function pendingFor(id, credential = { kind: "token", token: TOKEN }) {
  const keys = await loadKeys(env.DEPLOYER_MASTER_KEY);
  return { id, kind: credential.kind, sealed: await seal(keys, "pending", id, credential), expiresOn: null };
}

async function expectFail(promise, code) {
  const error = await promise.then(() => null, (e) => e);
  expect(error).toBeInstanceOf(Fail);
  expect(error.code).toBe(code);
  return error;
}

describe("Deployer tenant space", () => {
  let storage, clock, calls, tenant, respond;

  beforeEach(() => {
    storage = createFakeKv();
    clock = { now: 1_800_000_000_000 };
    calls = [];
    respond = () => cfJson([]);
    tenant = new TenantCore({ storage, env, deps: { now: () => clock.now, fetch: async (url, init) => (calls.push({ url: String(url), init }), respond(String(url), init)) } });
  });

  const create = async (password = "correct horse 1") => tenant.create({ accountId: ACCOUNT, accountName: "Test account", password, confirm: password, pending: await pendingFor("p1"), ip: "ip1" });

  it("creates a space, keeps only a password hash and a sealed credential", async () => {
    const { session } = await create();
    expect(session.length).toBeGreaterThan(30);
    const dump = JSON.stringify([...storage.map.entries()]);
    expect(dump).not.toContain("correct horse 1");
    expect(dump).not.toContain(TOKEN);
    expect(dump).not.toContain(session); // sessions are stored by their hash
    expect((await storage.get("profile")).passwordHash).toMatch(/^s1\$32768\$8\$3\$/);
    expect(await tenant.auth(session)).toMatchObject({ accountId: ACCOUNT, sudo: true });
    await expectFail(create(), "space_exists");
  });

  it("refuses a weak or mismatched password", async () => {
    await expectFail(tenant.create({ accountId: ACCOUNT, accountName: "x", password: "short", confirm: "short", pending: await pendingFor("p1") }), "password_short");
    await expectFail(tenant.create({ accountId: ACCOUNT, accountName: "x", password: "long enough 1", confirm: "long enough 2", pending: await pendingFor("p1") }), "password_mismatch");
    expect(await tenant.exists()).toBe(false);
  });

  it("a credential sealed for another id or account cannot be opened", async () => {
    const stolen = await pendingFor("p1");
    await expect(tenant.create({ accountId: ACCOUNT, accountName: "x", password: "long enough 1", confirm: "long enough 1", pending: { ...stolen, id: "p2" } })).rejects.toThrow();
    expect(await tenant.exists()).toBe(false);

    await create();
    const other = new TenantCore({ storage: createFakeKv(), env, deps: { now: () => clock.now } });
    await other.storage.put("profile", { accountId: OTHER, accountName: "other", passwordHash: "x" });
    await other.storage.put("cred", await storage.get("cred")); // copied from the first tenant
    await expect(other.zones()).rejects.toThrow();
  });

  it("locks after five wrong passwords and tells the reason in the audit trail", async () => {
    await create();
    for (let i = 0; i < 4; i++) await expectFail(tenant.login({ password: "wrong-password", ip: "ip2" }), "wrong_password");
    await expectFail(tenant.login({ password: "wrong-password", ip: "ip2" }), "locked");
    await expectFail(tenant.login({ password: "correct horse 1", ip: "ip2" }), "locked");
    clock.now += 15 * 60_000 + 1;
    const { session } = await tenant.login({ password: "correct horse 1", ip: "ip2" });
    expect(await tenant.auth(session)).toBeTruthy();
    const audit = (await tenant.overview()).audit;
    expect(audit.some((a) => a.action === "login" && a.outcome === "denied" && a.data.locked)).toBe(true);
    expect(JSON.stringify(audit)).not.toContain("wrong-password");
  });

  it("sessions expire when idle and sensitive actions need a recent password", async () => {
    const { session } = await create();
    clock.now += 11 * 60_000;
    expect((await tenant.auth(session)).sudo).toBe(false);
    await expectFail(tenant.guard({ sessionId: session, ip: "ip1", action: "x" }), "reauth_required");
    await expectFail(tenant.guard({ sessionId: session, password: "nope-nope", ip: "ip1", action: "x" }), "wrong_password");
    expect(await tenant.guard({ sessionId: session, password: "correct horse 1", ip: "ip1", action: "x" })).toBe(true);
    expect(await tenant.guard({ sessionId: session, ip: "ip1", action: "x" })).toBe(true);
    clock.now += 25 * 3600_000;
    expect(await tenant.auth(session)).toBeNull();
    expect(await tenant.auth("made-up-session")).toBeNull();
  });

  it("changing the password ends the other sessions", async () => {
    const { session } = await create();
    const second = (await tenant.login({ password: "correct horse 1", ip: "ip3" })).session;
    await expectFail(tenant.changePassword({ sessionId: session, current: "bad-password", password: "new password 22", confirm: "new password 22", ip: "ip1" }), "wrong_password");
    await expectFail(tenant.changePassword({ sessionId: session, current: "correct horse 1", password: "correct horse 1", confirm: "correct horse 1", ip: "ip1" }), "password_same");
    await tenant.changePassword({ sessionId: session, current: "correct horse 1", password: "new password 22", confirm: "new password 22", ip: "ip1" });
    expect(await tenant.auth(session)).toBeTruthy();
    expect(await tenant.auth(second)).toBeNull();
    await expectFail(tenant.login({ password: "correct horse 1", ip: "ip3" }), "wrong_password");
    expect((await tenant.login({ password: "new password 22", ip: "ip3" })).session).toBeTruthy();
  });

  it("a fresh connection can reset a forgotten password and replaces the credential", async () => {
    const { session } = await create();
    const result = await tenant.resetPassword({ password: "after reset 99", confirm: "after reset 99", pending: await pendingFor("p9", { kind: "token", token: "cfut_another-token-value-abcdefgh" }), ip: "ip4" });
    expect(await tenant.auth(session)).toBeNull();
    expect(await tenant.auth(result.session)).toBeTruthy();
    respond = () => cfJson([]);
    await tenant.zones();
    expect(calls.at(-1).init.headers.authorization).toBe("Bearer cfut_another-token-value-abcdefgh");
  });

  it("validates what a run may target before anything starts", async () => {
    await create();
    await expectFail(tenant.start({ kind: "update", ip: "ip1" }), "not_installed");
    await expectFail(tenant.start({ kind: "install", mode: "workers_dev", workerName: "Bad_Name", ip: "ip1" }), "bad_worker_name");
    await expectFail(tenant.start({ kind: "install", mode: "custom", workerName: "jb-router", hostname: "not a host", zoneId: ZONE, ip: "ip1" }), "bad_hostname");
    await expectFail(tenant.start({ kind: "install", mode: "custom", workerName: "jb-router", hostname: "r.example.com", zoneId: "nope", ip: "ip1" }), "bad_zone");
    expect(calls.length).toBe(0);
    expect(await storage.get("activeRun")).toBeUndefined();
  });

  it("runs one deployment at a time and reports a real failure, never the token", async () => {
    await create();
    const { runId } = await tenant.start({ kind: "install", mode: "workers_dev", workerName: "jb-router", ip: "ip1" });
    expect(storage.alarmAt).toBe(clock.now);
    await expectFail(tenant.start({ kind: "install", mode: "workers_dev", workerName: "jb-router", ip: "ip1" }), "run_active");
    await expectFail(tenant.disconnect({ ip: "ip1" }), "run_active");

    respond = () => cfJson(null, 403);
    await tenant.alarm();
    const run = await tenant.getRun(runId);
    expect(run.status).toBe("failed");
    expect(run.error).toMatchObject({ step: "connect", kind: "permission" });
    expect(run.steps.find((s) => s.id === "connect").status).toBe("failed");
    expect(run.steps.find((s) => s.id === "worker").status).toBe("pending");
    expect(JSON.stringify(run)).not.toContain(TOKEN);
    expect(await storage.get("activeRun")).toBeUndefined();
    const overview = await tenant.overview();
    expect(overview.runs[0]).toMatchObject({ id: runId, status: "failed", error: { step: "connect" } });
    expect(overview.audit.some((a) => a.action === "install.failed")).toBe(true);
    expect(overview.config.installed).toBeUndefined();
    await expectFail(tenant.getRun("../profile"), "no_run");
  });

  it("disconnecting forgets the credential; the space and its history stay", async () => {
    await create();
    expect(await tenant.disconnect({ ip: "ip1" })).toEqual({ kind: "token", revoked: null });
    expect(await storage.get("cred")).toBeUndefined();
    await expectFail(tenant.zones(), "not_connected");
    await expectFail(tenant.start({ kind: "install", mode: "workers_dev", workerName: "jb-router", ip: "ip1" }), "not_connected");
    expect((await tenant.overview()).connection).toBeNull();
    await tenant.destroy({ ip: "ip1" });
    expect(storage.map.size).toBe(0);
  });

  it("renews OAuth access once it is about to expire and revokes it on disconnect", async () => {
    const oauthEnv = { ...env, CF_OAUTH_CLIENT_ID: "client", CF_OAUTH_CLIENT_SECRET: "secret", PUBLIC_ORIGIN: "https://deployer.example" };
    tenant = new TenantCore({ storage, env: oauthEnv, deps: { now: () => clock.now, fetch: async (url, init) => (calls.push({ url: String(url), init }), respond(String(url), init)) } });
    await tenant.create({ accountId: ACCOUNT, accountName: "x", password: "correct horse 1", confirm: "correct horse 1", pending: await pendingFor("p1", { kind: "oauth", accessToken: "old-access-token-000000", refreshToken: "refresh-1", expiresAt: clock.now + 60_000 }), ip: "ip1" });
    respond = (url) => (url.includes("/oauth2/token") ? new Response(JSON.stringify({ access_token: "new-access-token-111111", refresh_token: "refresh-2", expires_in: 3600 })) : url.includes("/oauth2/revoke") ? new Response("{}") : cfJson([]));
    await tenant.zones();
    expect(calls[0].url).toContain("/oauth2/token");
    expect(calls[0].init.body).toContain("refresh_token=refresh-1");
    expect(calls[1].init.headers.authorization).toBe("Bearer new-access-token-111111");
    await tenant.zones();
    expect(calls.filter((c) => c.url.includes("/oauth2/token")).length).toBe(1);
    expect(await tenant.disconnect({ ip: "ip1" })).toEqual({ kind: "oauth", revoked: true });
    expect(calls.at(-1).init.body).toBe("token=refresh-2");
  });
});
