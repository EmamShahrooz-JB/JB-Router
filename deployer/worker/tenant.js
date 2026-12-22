/**
 * One space per Cloudflare account: its password, its sealed Cloudflare
 * credential, what was deployed, the runs and the audit trail. Each space is
 * its own Durable Object, so one user's data is never in the same storage as
 * another's, and all Cloudflare calls for an account are made from here: the
 * credential is opened inside this object and never handed out.
 *
 * Storage keys
 *   profile        { accountId, accountName, createdAt, passwordHash, passwordChangedAt }
 *   cred           sealed { kind: "token" | "oauth", token | accessToken/refreshToken/expiresAt }
 *   connection     { kind, connectedAt, expiresOn, broken } (nothing secret)
 *   config         { workerName, mode, url, domain, installed, lastDeploy }
 *   reveal         sealed first password of the new JB-Router, readable once
 *   lock           { fails, until } failed password attempts
 *   session:<h>    { createdAt, seenAt, sudoUntil, ip }, keyed by the SHA-256 of the session id
 *   run:<id>, runs, activeRun, audit:<time>
 */
import * as api from "./cfapi.js";
import { CfError } from "./cfapi.js";
import { PASSWORD_MAX, PASSWORD_MIN, hashPassword, loadKeys, open, randomId, seal, sha256Hex, verifyPassword } from "./crypto.js";
import { WORKER_NAME, inspectDomain, normalizeHostname } from "./domains.js";
import { oauthConfig, refreshAccess, revokeAccess } from "./oauth.js";
import { JB_ROUTER_BINDING, advance, newRun } from "./pipeline.js";

const SESSION_TTL = 7 * 24 * 3600_000;
const SESSION_IDLE = 24 * 3600_000;
const SUDO_TTL = 10 * 60_000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;
const KEEP_RUNS = 30;
const KEEP_AUDIT = 200;
const STALE_RUN_MS = 12 * 60_000;

/** An error meant for the user: an HTTP status, a stable code, a plain message. */
export class Fail extends Error {
  constructor(status, code, message, extra = null) {
    super(message);
    this.name = "Fail";
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function checkNewPassword(password, confirm) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) throw new Fail(400, "password_short", `The password needs at least ${PASSWORD_MIN} characters`);
  if (password.length > PASSWORD_MAX) throw new Fail(400, "password_long", `The password can have at most ${PASSWORD_MAX} characters`);
  if (password !== confirm) throw new Fail(400, "password_mismatch", "The two passwords are not the same");
}

const finished = (run) => run.status === "succeeded" || run.status === "failed";

export class TenantCore {
  /** @param {{ storage: any, env: any, deps?: { fetch?: typeof fetch, now?: () => number } }} options */
  constructor({ storage, env, deps = {} }) {
    this.storage = storage;
    this.env = env;
    this.fetch = deps.fetch || ((...args) => fetch(...args));
    this.now = deps.now || (() => Date.now());
    this.streams = new Map();
  }

  keys() {
    return loadKeys(this.env.DEPLOYER_MASTER_KEY);
  }

  // ---------------------------------------------------------------- basics

  async exists() {
    return !!(await this.storage.get("profile"));
  }

  async publicName() {
    return (await this.storage.get("profile"))?.accountName || null;
  }

  async #profile() {
    const profile = await this.storage.get("profile");
    if (!profile) throw new Fail(404, "no_space", "There is no Deployer space for this Cloudflare account");
    return profile;
  }

  async #audit(action, outcome, ip, data = null) {
    const at = this.now();
    await this.storage.put(`audit:${String(at).padStart(15, "0")}:${randomId(4)}`, { at, action, outcome, ip: ip || null, ...(data ? { data } : {}) });
    const all = await this.storage.list({ prefix: "audit:" });
    if (all.size > KEEP_AUDIT + 20) {
      const extra = [...all.keys()].slice(0, all.size - KEEP_AUDIT);
      await this.storage.delete(extra);
    }
  }

  // ------------------------------------------------------------- passwords

  async #checkPassword(password, ip, action) {
    const profile = await this.#profile();
    const now = this.now();
    const lock = (await this.storage.get("lock")) || { fails: 0, until: 0 };
    if (lock.until > now) throw new Fail(429, "locked", "Too many wrong passwords. Try again later", { retryAfter: Math.ceil((lock.until - now) / 1000) });
    const ok = typeof password === "string" && password.length <= PASSWORD_MAX && (await verifyPassword(await this.keys(), password, profile.passwordHash));
    if (!ok) {
      lock.fails += 1;
      const locked = lock.fails >= MAX_FAILS;
      await this.storage.put("lock", locked ? { fails: 0, until: now + LOCK_MS } : lock);
      await this.#audit(action, "denied", ip, { reason: "wrong password", ...(locked ? { locked: true } : {}) });
      if (locked) throw new Fail(429, "locked", "Too many wrong passwords. Try again later", { retryAfter: LOCK_MS / 1000 });
      throw new Fail(403, "wrong_password", "The password is not correct", { remaining: MAX_FAILS - lock.fails });
    }
    if (lock.fails || lock.until) await this.storage.delete("lock");
    return profile;
  }

  async #issueSession(ip) {
    const id = randomId(32);
    const now = this.now();
    await this.storage.put(`session:${await sha256Hex(id)}`, { createdAt: now, seenAt: now, sudoUntil: now + SUDO_TTL, ip: ip || null });
    return id;
  }

  async #dropSessions(exceptId = null) {
    const keep = exceptId ? `session:${await sha256Hex(exceptId)}` : null;
    const all = await this.storage.list({ prefix: "session:" });
    const gone = [...all.keys()].filter((key) => key !== keep);
    if (gone.length) await this.storage.delete(gone);
  }

  async #storeCredential(accountId, pending) {
    const keys = await this.keys();
    const cred = await open(keys, "pending", pending.id, pending.sealed);
    await this.storage.put("cred", await seal(keys, "cred", accountId, cred));
    await this.storage.put("connection", { kind: cred.kind, connectedAt: this.now(), expiresOn: pending.expiresOn || null, broken: false });
  }

  /** First time: the password is set and the connection that was just made is kept. */
  async create({ accountId, accountName, password, confirm, pending, ip }) {
    if (await this.exists()) throw new Fail(409, "space_exists", "This Cloudflare account already has a Deployer space");
    checkNewPassword(password, confirm);
    const now = this.now();
    await this.#storeCredential(accountId, pending);
    await this.storage.put("profile", { accountId, accountName, createdAt: now, passwordHash: await hashPassword(await this.keys(), password), passwordChangedAt: now });
    await this.storage.put("config", {});
    await this.#audit("space.created", "ok", ip, { via: pending.kind });
    return { session: await this.#issueSession(ip) };
  }

  /** `pending` is a connection made just before signing in; it replaces the stored one. */
  async login({ password, ip, pending = null }) {
    const profile = await this.#checkPassword(password, ip, "login");
    if (pending) {
      await this.#storeCredential(profile.accountId, pending);
      await this.#audit("connection.replaced", "ok", ip, { via: pending.kind });
    }
    await this.#audit("login", "ok", ip);
    return { session: await this.#issueSession(ip), accountName: profile.accountName };
  }

  /**
   * Forgotten password. Whoever can connect this Cloudflare account again
   * already controls its Workers, so a fresh connection is accepted as proof.
   * The stored credential is replaced by the one just presented and every
   * session ends.
   */
  async resetPassword({ password, confirm, pending, ip }) {
    const profile = await this.#profile();
    checkNewPassword(password, confirm);
    await this.#storeCredential(profile.accountId, pending);
    await this.storage.put("profile", { ...profile, passwordHash: await hashPassword(await this.keys(), password), passwordChangedAt: this.now() });
    await this.storage.delete("lock");
    await this.#dropSessions();
    await this.#audit("password.reset", "ok", ip, { via: pending.kind });
    return { session: await this.#issueSession(ip), accountName: profile.accountName };
  }

  async auth(sessionId) {
    if (!sessionId) return null;
    const key = `session:${await sha256Hex(sessionId)}`;
    const session = await this.storage.get(key);
    const profile = await this.storage.get("profile");
    if (!session || !profile) return null;
    const now = this.now();
    if (now - session.createdAt > SESSION_TTL || now - session.seenAt > SESSION_IDLE) {
      await this.storage.delete(key);
      return null;
    }
    if (now - session.seenAt > 5 * 60_000) await this.storage.put(key, { ...session, seenAt: now });
    return { accountId: profile.accountId, accountName: profile.accountName, sudo: session.sudoUntil > now };
  }

  async logout(sessionId) {
    if (sessionId) await this.storage.delete(`session:${await sha256Hex(sessionId)}`);
  }

  /**
   * Sensitive actions need a password that was entered in the last ten
   * minutes. With `password` it is checked now; without, the recent check counts.
   */
  async guard({ sessionId, password = null, ip, action }) {
    const key = `session:${await sha256Hex(sessionId)}`;
    const session = await this.storage.get(key);
    if (!session) throw new Fail(401, "signed_out", "Sign in again");
    if (password != null && password !== "") {
      await this.#checkPassword(password, ip, action);
      await this.storage.put(key, { ...session, sudoUntil: this.now() + SUDO_TTL });
      return true;
    }
    if (session.sudoUntil > this.now()) return true;
    throw new Fail(403, "reauth_required", "Enter your password to continue");
  }

  async changePassword({ sessionId, current, password, confirm, ip }) {
    const profile = await this.#checkPassword(current, ip, "password.change");
    checkNewPassword(password, confirm);
    if (password === current) throw new Fail(400, "password_same", "The new password is the same as the current one");
    await this.storage.put("profile", { ...profile, passwordHash: await hashPassword(await this.keys(), password), passwordChangedAt: this.now() });
    await this.#dropSessions(sessionId);
    await this.#audit("password.changed", "ok", ip);
    return true;
  }

  // ------------------------------------------------------------ connection

  /**
   * Opens the credential for Cloudflare calls. OAuth access is renewed here.
   * A refresh token is good for one use, and two renewals at once would end
   * the whole grant, so they are queued behind one another.
   */
  async #conn() {
    const previous = this.connecting || Promise.resolve();
    const mine = previous.catch(() => null).then(() => this.#openCredential());
    this.connecting = mine;
    return mine;
  }

  async #openCredential() {
    const profile = await this.#profile();
    const box = await this.storage.get("cred");
    if (!box) throw new Fail(409, "not_connected", "No Cloudflare account is connected");
    const keys = await this.keys();
    let cred = await open(keys, "cred", profile.accountId, box);
    if (cred.kind === "oauth" && cred.expiresAt - this.now() < 120_000) {
      const config = oauthConfig(this.env, this.env.PUBLIC_ORIGIN || "");
      try {
        if (!config || !cred.refreshToken) throw new Error("no refresh possible");
        const fresh = await refreshAccess(config, cred.refreshToken, this.fetch);
        cred = { kind: "oauth", accessToken: fresh.accessToken, refreshToken: fresh.refreshToken || cred.refreshToken, expiresAt: this.now() + fresh.expiresIn * 1000 };
        await this.storage.put("cred", await seal(keys, "cred", profile.accountId, cred));
      } catch {
        const connection = (await this.storage.get("connection")) || {};
        await this.storage.put("connection", { ...connection, broken: true });
        throw new CfError("The Cloudflare authorization has ended. Connect the account again", { status: 401, kind: "auth" });
      }
    }
    return { token: cred.kind === "oauth" ? cred.accessToken : cred.token, fetch: this.fetch };
  }

  async replaceCredential({ pending, ip }) {
    const profile = await this.#profile();
    await this.#storeCredential(profile.accountId, pending);
    await this.#audit("connection.replaced", "ok", ip, { via: pending.kind });
    return true;
  }

  /** Forgets the credential. An OAuth grant is also revoked at Cloudflare. */
  async disconnect({ ip }) {
    const profile = await this.#profile();
    if (await this.storage.get("activeRun")) throw new Fail(409, "run_active", "A deployment is running. Wait until it has finished");
    const box = await this.storage.get("cred");
    let revoked = null;
    if (box) {
      const cred = await open(await this.keys(), "cred", profile.accountId, box).catch(() => null);
      if (cred?.kind === "oauth") {
        const config = oauthConfig(this.env, this.env.PUBLIC_ORIGIN || "");
        revoked = config ? await revokeAccess(config, cred.refreshToken || cred.accessToken, this.fetch) : false;
      }
    }
    const kind = (await this.storage.get("connection"))?.kind || null;
    await this.storage.delete(["cred", "connection"]);
    await this.#audit("connection.removed", "ok", ip, { kind, ...(revoked == null ? {} : { revokedAtCloudflare: revoked }) });
    return { kind, revoked };
  }

  async destroy({ ip }) {
    if (await this.storage.get("activeRun")) throw new Fail(409, "run_active", "A deployment is running. Wait until it has finished");
    await this.disconnect({ ip }).catch(() => null);
    await this.storage.deleteAlarm();
    await this.storage.deleteAll();
    return true;
  }

  // ----------------------------------------------------------------- reads

  async overview() {
    const profile = await this.#profile();
    const audit = [...(await this.storage.list({ prefix: "audit:", reverse: true, limit: 60 })).values()];
    return {
      account: { id: profile.accountId, name: profile.accountName, createdAt: profile.createdAt, passwordChangedAt: profile.passwordChangedAt },
      connection: (await this.storage.get("connection")) || null,
      config: (await this.storage.get("config")) || {},
      activeRun: (await this.storage.get("activeRun")) || null,
      runs: (await this.storage.get("runs")) || [],
      hasInitialPassword: !!(await this.storage.get("reveal")),
      audit,
    };
  }

  /** What is really there right now: asks Cloudflare and the deployed JB-Router. */
  async status() {
    const profile = await this.#profile();
    const config = (await this.storage.get("config")) || {};
    if (!config.workerName) return { installed: false };
    const out = { installed: true, checkedAt: this.now(), worker: null, health: null };
    try {
      const conn = await this.#conn();
      const scripts = await api.listScripts(conn, profile.accountId);
      const found = scripts.find((s) => s.name === config.workerName);
      out.worker = found ? { exists: true, modifiedOn: found.modifiedOn } : { exists: false };
    } catch (error) {
      out.worker = { error: { kind: error.kind || error.code || "internal", message: String(error.message).slice(0, 300) } };
    }
    if (config.url) {
      const started = this.now();
      try {
        const response = await this.fetch(`${config.url}/api/version`, { headers: { accept: "application/json", "user-agent": "JB-Router-Deployer" }, redirect: "manual", signal: AbortSignal.timeout(8000) });
        const body = response.status === 200 ? await response.json().catch(() => null) : (await response.body?.cancel(), null);
        out.health = { ok: response.status === 200 && !!body, status: response.status, ms: this.now() - started, version: body ? String(body.installedVersion || body.currentVersion || "") : null };
      } catch (error) {
        out.health = { ok: false, status: 0, reason: error?.name === "TimeoutError" ? "timeout" : "unreachable" };
      }
    }
    return out;
  }

  async zones() {
    const profile = await this.#profile();
    const zones = await api.listZones(await this.#conn(), profile.accountId);
    return zones.sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name, status, paused, type }) => ({ id, name, status, paused, type }));
  }

  /** Before the first deployment: is the name free, and can workers.dev be used? */
  async preflight({ workerName }) {
    const profile = await this.#profile();
    if (!WORKER_NAME.test(String(workerName || ""))) throw new Fail(400, "bad_worker_name", "A Worker name has lower-case letters, digits and hyphens only");
    const config = (await this.storage.get("config")) || {};
    const conn = await this.#conn();
    const [scripts, subdomain] = await Promise.all([api.listScripts(conn, profile.accountId), api.getSubdomain(conn, profile.accountId)]);
    const found = scripts.find((s) => s.name === workerName);
    let isJbRouter = null;
    if (found) {
      const live = await api.getScriptSettings(conn, profile.accountId, workerName);
      isJbRouter = live.bindings.some((b) => b.type === "durable_object_namespace" && b.name === JB_ROUTER_BINDING);
    }
    return { workerName, subdomain, exists: !!found, ours: !!found && config.workerName === workerName && !!config.installed, isJbRouter, modifiedOn: found?.modifiedOn || null };
  }

  async inspect({ zoneId, hostname, workerName }) {
    const profile = await this.#profile();
    const host = normalizeHostname(hostname);
    if (!host) throw new Fail(400, "bad_hostname", "This is not a valid host name");
    if (!/^[0-9a-f]{32}$/.test(String(zoneId || ""))) throw new Fail(400, "bad_zone", "Choose one of your domains");
    const config = (await this.storage.get("config")) || {};
    return inspectDomain(await this.#conn(), profile.accountId, { zoneId, hostname: host, workerName: config.workerName || workerName || "jb-router" });
  }

  /** The first password of a newly installed JB-Router. It can be read once. */
  async reveal({ ip }) {
    const profile = await this.#profile();
    const box = await this.storage.get("reveal");
    if (!box) throw new Fail(404, "nothing_to_reveal", "The first password was already shown");
    const value = await open(await this.keys(), "reveal", profile.accountId, box);
    await this.storage.delete("reveal");
    await this.#audit("initial_password.shown", "ok", ip);
    return value;
  }

  // ------------------------------------------------------------------ runs

  async start({ kind, mode, zoneId, hostname, workerName, adopt, ip }) {
    const profile = await this.#profile();
    const config = (await this.storage.get("config")) || {};
    if (!(await this.storage.get("cred"))) throw new Fail(409, "not_connected", "No Cloudflare account is connected");

    const activeId = await this.storage.get("activeRun");
    if (activeId) {
      const active = await this.storage.get(`run:${activeId}`);
      if (active && !finished(active) && this.now() - active.heartbeat < STALE_RUN_MS) throw new Fail(409, "run_active", "A deployment is already running", { runId: activeId });
      if (active && !finished(active)) await this.#close(active, { step: null, kind: "interrupted", message: "The run stopped without finishing. Nothing more was changed; start it again" });
    }

    let params;
    if (kind === "install") {
      if (config.installed) throw new Fail(409, "already_installed", "JB-Router is already installed from this space. Use update or redeploy");
      params = this.#target({ mode, zoneId, hostname, workerName: workerName || "jb-router" });
      params.tag = null;
      params.adopt = !!adopt;
    } else if (kind === "update" || kind === "redeploy") {
      if (!config.installed) throw new Fail(409, "not_installed", "Nothing is installed yet");
      params = { workerName: config.workerName, mode: config.mode || "workers_dev", zoneId: config.domain?.zoneId || null, hostname: config.domain?.hostname || null, tag: kind === "redeploy" ? config.installed.tag : null, adopt: false };
    } else if (kind === "domain") {
      if (!config.installed) throw new Fail(409, "not_installed", "Nothing is installed yet");
      params = this.#target({ mode, zoneId, hostname, workerName: config.workerName });
    } else throw new Fail(400, "bad_kind", "Unknown kind of run");

    const run = newRun(kind, params, this.now());
    await this.storage.put(`run:${run.id}`, run);
    await this.storage.put("activeRun", run.id);
    await this.#index(run);
    await this.#audit(`${kind}.started`, "ok", ip, { runId: run.id, worker: params.workerName, address: params.mode === "custom" ? params.hostname : "workers.dev" });
    await this.storage.setAlarm(this.now());
    return { runId: run.id, accountId: profile.accountId };
  }

  #target({ mode, zoneId, hostname, workerName }) {
    if (!WORKER_NAME.test(String(workerName || ""))) throw new Fail(400, "bad_worker_name", "A Worker name has lower-case letters, digits and hyphens only");
    if (mode === "workers_dev") return { workerName, mode, zoneId: null, hostname: null };
    if (mode !== "custom") throw new Fail(400, "bad_mode", "Choose workers.dev or your own domain");
    const host = normalizeHostname(hostname);
    if (!host) throw new Fail(400, "bad_hostname", "This is not a valid host name");
    if (!/^[0-9a-f]{32}$/.test(String(zoneId || ""))) throw new Fail(400, "bad_zone", "Choose one of your domains");
    return { workerName, mode, zoneId, hostname: host };
  }

  async #index(run) {
    const list = ((await this.storage.get("runs")) || []).filter((r) => r.id !== run.id);
    list.unshift({ id: run.id, kind: run.kind, status: run.status, createdAt: run.createdAt, finishedAt: run.finishedAt, version: run.release?.version || run.result?.version || null, address: run.params.mode === "custom" ? run.params.hostname : "workers.dev", error: run.error ? { step: run.error.step, kind: run.error.kind } : null });
    const dropped = list.splice(KEEP_RUNS);
    await this.storage.put("runs", list);
    if (dropped.length) await this.storage.delete(dropped.map((r) => `run:${r.id}`));
  }

  async #close(run, error) {
    run.status = "failed";
    run.finishedAt = this.now();
    run.error = error;
    for (const s of run.steps) if (s.status === "running") s.status = "failed";
    await this.storage.put(`run:${run.id}`, run);
    await this.storage.delete("activeRun");
    await this.#index(run);
    this.#broadcast(run);
  }

  async getRun(id) {
    const run = /^[A-Za-z0-9_-]{6,24}$/.test(String(id || "")) ? await this.storage.get(`run:${id}`) : null;
    if (!run) throw new Fail(404, "no_run", "This run does not exist");
    return run;
  }

  #broadcast(run) {
    const listeners = this.streams.get(run.id);
    if (!listeners?.size) return;
    const chunk = new TextEncoder().encode(`data: ${JSON.stringify(run)}\n\n`);
    for (const controller of [...listeners]) {
      try {
        controller.enqueue(chunk);
        if (finished(run)) controller.close();
      } catch {
        listeners.delete(controller);
      }
    }
    if (finished(run)) this.streams.delete(run.id);
  }

  /** Server-sent events: the whole run on every change, closed when it ends. */
  async subscribe(id) {
    const run = await this.getRun(id);
    let mine;
    const stream = new ReadableStream({
      start: (controller) => {
        mine = controller;
        controller.enqueue(new TextEncoder().encode(`retry: 2000\n\ndata: ${JSON.stringify(run)}\n\n`));
        if (finished(run)) return controller.close();
        if (!this.streams.has(id)) this.streams.set(id, new Set());
        this.streams.get(id).add(controller);
        return undefined;
      },
      cancel: () => {
        this.streams.get(id)?.delete(mine);
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
  }

  async alarm() {
    const id = await this.storage.get("activeRun");
    if (!id) return;
    const run = await this.storage.get(`run:${id}`);
    if (!run || finished(run)) {
      await this.storage.delete("activeRun");
      return;
    }
    const profile = await this.#profile();
    const config = (await this.storage.get("config")) || {};
    run.ticks = (run.ticks || 0) + 1;
    if (run.ticks > 150) return this.#close(run, { step: null, kind: "interrupted", message: "The run was stopped after too many attempts" });

    const keys = await this.keys();
    const result = await advance({
      run,
      accountId: profile.accountId,
      config,
      credentialKind: (await this.storage.get("connection"))?.kind || "token",
      conn: () => this.#conn(),
      save: async () => {
        await this.storage.put(`run:${run.id}`, run);
        this.#broadcast(run);
      },
      saveConfig: () => this.storage.put("config", config),
      setReveal: async (password) => this.storage.put("reveal", await seal(keys, "reveal", profile.accountId, { password, worker: run.params.workerName, at: this.now() })),
      deps: { fetch: this.fetch, now: this.now },
    });

    if (result.again == null) {
      await this.storage.delete("activeRun");
      await this.#index(run);
      await this.#audit(`${run.kind}.${run.status}`, run.status === "succeeded" ? "ok" : "failed", null, { runId: run.id, ...(run.result ? { version: run.result.version, url: run.result.url } : {}), ...(run.error ? { step: run.error.step, reason: run.error.message } : {}) });
      this.#broadcast(run);
    } else {
      await this.storage.setAlarm(this.now() + result.again);
    }
    return undefined;
  }
}
