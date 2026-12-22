/**
 * JB-Router Deployer: installs the latest signed JB-Router release on the
 * user's own Cloudflare account, from the browser.
 *
 *   /api/*    handled here
 *   the rest  the single page and its files in dist/client (Workers Static Assets)
 *
 * Two Durable Object classes hold all state: Tenant (one per Cloudflare
 * account) and Lobby (connections under way, attempt counters, the latest
 * release). The Worker itself keeps nothing.
 */
import { DurableObject } from "cloudflare:workers";
import * as api from "./cfapi.js";
import { CfError } from "./cfapi.js";
import { ConfigError, ipTag, loadKeys, open, randomId, readSigned, seal, signValue } from "./crypto.js";
import { checkWrite, clearCookie, clientIp, cookie, failure, getCookie, json, missingPage, readCookies, readJson, redirect } from "./http.js";
import { LobbyCore } from "./lobby.js";
import { OAuthError, authorizeUrl, exchangeCode, oauthConfig, pkcePair } from "./oauth.js";
import { publicPermissions } from "./permissions.js";
import { PROJECT } from "./release.js";
import { Fail, TenantCore, checkNewPassword } from "./tenant.js";

// ------------------------------------------------------------ Durable Objects

/** Errors lose their fields across a Durable Object call, so results travel in an envelope. */
async function envelope(fn) {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    if (error instanceof Fail) return { ok: false, fail: { status: error.status, code: error.code, message: error.message, extra: error.extra } };
    if (error instanceof CfError) return { ok: false, cf: { kind: error.kind, message: error.message, status: error.status, code: error.code } };
    if (error instanceof ConfigError) return { ok: false, config: error.message };
    console.error("durable object call failed:", error?.name, String(error?.message).slice(0, 200));
    return { ok: false, fail: { status: 500, code: "internal", message: "Something went wrong on our side" } };
  }
}

const TENANT_METHODS = new Set(["exists", "publicName", "create", "login", "resetPassword", "auth", "logout", "guard", "changePassword", "replaceCredential", "disconnect", "destroy", "overview", "status", "zones", "preflight", "inspect", "reveal", "start", "getRun"]);

export class Tenant extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new TenantCore({ storage: ctx.storage, env });
  }

  call(method, args) {
    if (!TENANT_METHODS.has(method)) throw new Error("unknown method");
    return envelope(() => this.core[method](args));
  }

  /** Only the live event stream of a run comes in as a request. */
  async fetch(request) {
    const id = new URL(request.url).pathname.split("/").pop();
    try {
      return await this.core.subscribe(id);
    } catch {
      return new Response(null, { status: 404 });
    }
  }

  alarm() {
    return this.core.alarm();
  }
}

const LOBBY_METHODS = new Set(["putPending", "getPending", "choosePending", "dropPending", "putOauthState", "takeOauthState", "hit", "release", "noteTenant", "forgetTenant"]);

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new LobbyCore({ storage: ctx.storage });
  }

  call(method, ...args) {
    if (!LOBBY_METHODS.has(method)) throw new Error("unknown method");
    return envelope(() => this.core[method](...args));
  }

  alarm() {
    return this.core.alarm();
  }
}

function unwrap(result) {
  if (result.ok) return result.value;
  if (result.fail) throw new Fail(result.fail.status, result.fail.code, result.fail.message, result.fail.extra);
  if (result.cf) throw new CfError(result.cf.message, result.cf);
  throw new ConfigError(result.config || "not configured");
}

// ------------------------------------------------------------------- context

const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const WINDOW = 10 * 60_000;

async function context(request, env, url) {
  const keys = await loadKeys(env.DEPLOYER_MASTER_KEY);
  const cookies = readCookies(request);
  const lobbyStub = env.LOBBY.get(env.LOBBY.idFromName("global"));
  const ip = await ipTag(keys, clientIp(request));
  const cx = {
    request,
    env,
    url,
    keys,
    ip,
    origin: String(env.PUBLIC_ORIGIN || url.origin).replace(/\/$/, ""),
    lobby: async (method, ...args) => unwrap(await lobbyStub.call(method, ...args)),
    tenantStub: (accountId) => env.TENANT.get(env.TENANT.idFromName(accountId)),
    tenant: async (accountId, method, args = {}) => unwrap(await cx.tenantStub(accountId).call(method, args)),
    limit: async (bucket, max) => {
      const hit = await cx.lobby("hit", bucket, ip, max, WINDOW);
      if (!hit.ok) throw new Fail(429, "too_many", "Too many attempts. Try again later", { retryAfter: hit.retryAfter });
    },
  };

  cx.session = null;
  const signed = await readSigned(keys, "session", getCookie(cookies, "jbd_s"));
  if (signed) {
    const [accountId, sessionId] = signed.split(".");
    if (ACCOUNT_ID.test(accountId || "") && sessionId) {
      const info = await cx.tenant(accountId, "auth", sessionId);
      if (info) cx.session = { accountId, sessionId, ...info };
    }
  }

  cx.pending = null;
  const pendingId = await readSigned(keys, "pending", getCookie(cookies, "jbd_p"));
  if (pendingId) {
    const record = await cx.lobby("getPending", pendingId);
    if (record) cx.pending = { id: pendingId, ...record };
  }

  const remembered = await readSigned(keys, "remember", getCookie(cookies, "jbd_r"));
  cx.remembered = remembered && ACCOUNT_ID.test(remembered) ? remembered : null;
  cx.oauthState = await readSigned(keys, "oauth", getCookie(cookies, "jbd_o"));
  return cx;
}

function requireSession(cx) {
  if (!cx.session) throw new Fail(401, "signed_out", "Sign in to continue");
  return cx.session;
}

async function body(cx) {
  const data = await readJson(cx.request);
  if (!data) throw new Fail(400, "bad_request", "The request could not be read");
  return data;
}

async function publicPending(cx) {
  if (!cx.pending) return null;
  const chosen = cx.pending.chosen;
  return { kind: cx.pending.kind, accounts: cx.pending.accounts, chosen, exists: chosen ? await cx.tenant(chosen, "exists") : null, expiresOn: cx.pending.expiresOn || null };
}

const pendingFor = (cx) => ({ id: cx.pending.id, sealed: cx.pending.sealed, kind: cx.pending.kind, expiresOn: cx.pending.expiresOn || null });

async function sessionCookies(cx, accountId, sessionId) {
  return [
    ["set-cookie", cookie("jbd_s", await signValue(cx.keys, "session", `${accountId}.${sessionId}`), { maxAge: 7 * 24 * 3600 })],
    ["set-cookie", cookie("jbd_r", await signValue(cx.keys, "remember", accountId), { maxAge: 365 * 24 * 3600 })],
    ["set-cookie", clearCookie("jbd_p")],
  ];
}

/** What the credential can do on one account. Reads only; nothing is changed. */
async function probe(conn, accountId) {
  const attempt = async (fn) => {
    try {
      return { ok: true, ...(await fn()) };
    } catch (error) {
      return { ok: false, kind: error.kind || "internal", message: String(error.message).slice(0, 200) };
    }
  };
  const [workers, subdomain, zones] = await Promise.all([
    attempt(async () => ({ count: (await api.listScripts(conn, accountId)).length })),
    attempt(async () => ({ name: await api.getSubdomain(conn, accountId) })),
    attempt(async () => ({ count: (await api.listZones(conn, accountId)).length })),
  ]);
  return { workers, subdomain, zones };
}

async function startPending(cx, credential, accounts, extra = {}) {
  const id = randomId(24);
  await cx.lobby("putPending", id, { kind: credential.kind, sealed: await seal(cx.keys, "pending", id, credential), accounts, ip: cx.ip, ...extra });
  let record = { id, kind: credential.kind, accounts, chosen: null, ...extra };
  if (accounts.length === 1) record = { id, ...(await cx.lobby("choosePending", id, accounts[0].id)) };
  cx.pending = record;
  return ["set-cookie", cookie("jbd_p", await signValue(cx.keys, "pending", id), { maxAge: 20 * 60, sameSite: "Lax" })];
}

// -------------------------------------------------------------------- routes

const routes = {
  "GET /api/state": async (cx) => {
    const release = await cx.lobby("release");
    return json({
      project: { name: PROJECT.name, repository: PROJECT.repository },
      oauth: !!oauthConfig(cx.env, cx.origin),
      release: { latest: release.latest, checkedAt: release.checkedAt, error: release.error },
      permissions: publicPermissions(),
      session: cx.session ? { accountId: cx.session.accountId, accountName: cx.session.accountName, sudo: cx.session.sudo } : null,
      pending: await publicPending(cx),
      remembered: cx.remembered && !cx.session ? { accountName: await cx.tenant(cx.remembered, "publicName") } : null,
    });
  },

  "POST /api/connect/token": async (cx) => {
    await cx.limit("connect", 12);
    const { token } = await body(cx);
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,200}$/.test(token.trim())) throw new Fail(400, "bad_token", "This does not look like a Cloudflare API token");
    const conn = { token: token.trim() };
    const accounts = await api.listAccounts(conn);
    if (!accounts.length) throw new Fail(400, "no_accounts", "This token cannot see any Cloudflare account. Add the Account Settings: Read permission");
    const verified = await api.verifyToken(conn, accounts[0].id).catch(() => null);
    if (verified && verified.status !== "active") throw new Fail(400, "token_inactive", `This token is ${verified.status}`);
    const header = await startPending(cx, { kind: "token", token: conn.token }, accounts, { expiresOn: verified?.expiresOn || null });
    return json({ pending: await publicPending(cx) }, 200, [header]);
  },

  "POST /api/connect/account": async (cx) => {
    if (!cx.pending) throw new Fail(409, "no_pending", "Connect your Cloudflare account first");
    const { accountId } = await body(cx);
    const record = ACCOUNT_ID.test(String(accountId || "")) ? await cx.lobby("choosePending", cx.pending.id, accountId) : null;
    if (!record) throw new Fail(400, "bad_account", "Choose one of the listed accounts");
    cx.pending = { id: cx.pending.id, ...record };
    return json({ pending: await publicPending(cx) });
  },

  "GET /api/connect/probe": async (cx) => {
    if (!cx.pending?.chosen) throw new Fail(409, "no_pending", "Connect your Cloudflare account first");
    const credential = await open(cx.keys, "pending", cx.pending.id, cx.pending.sealed);
    return json({ probe: await probe({ token: credential.kind === "oauth" ? credential.accessToken : credential.token }, cx.pending.chosen) });
  },

  "POST /api/connect/cancel": async (cx) => {
    if (cx.pending) await cx.lobby("dropPending", cx.pending.id);
    return json({ ok: true }, 200, [["set-cookie", clearCookie("jbd_p")]]);
  },

  "GET /api/oauth/start": async (cx) => {
    const config = oauthConfig(cx.env, cx.origin);
    if (!config) throw new Fail(404, "oauth_off", "Signing in with Cloudflare is not set up on this site");
    await cx.limit("oauth", 20);
    const state = randomId(24);
    const { verifier, challenge } = await pkcePair();
    await cx.lobby("putOauthState", state, { verifier, ip: cx.ip });
    return redirect(authorizeUrl(config, { state, challenge }), [["set-cookie", cookie("jbd_o", await signValue(cx.keys, "oauth", state), { maxAge: 600, sameSite: "Lax" })]]);
  },

  "GET /api/oauth/callback": async (cx) => {
    const back = (code) => redirect(`/?oauth=${encodeURIComponent(code)}`, [["set-cookie", clearCookie("jbd_o")]]);
    const config = oauthConfig(cx.env, cx.origin);
    if (!config) return back("off");
    if (cx.url.searchParams.get("error")) return back(cx.url.searchParams.get("error") === "access_denied" ? "denied" : "refused");
    const state = cx.url.searchParams.get("state") || "";
    const code = cx.url.searchParams.get("code") || "";
    // The state must be the one this browser started with, and is used once.
    const record = state && cx.oauthState === state ? await cx.lobby("takeOauthState", state) : null;
    if (!record || !code) return back("state");
    try {
      const tokens = await exchangeCode(config, { code, verifier: record.verifier });
      const accounts = await api.listAccounts({ token: tokens.accessToken });
      if (!accounts.length) return back("no_accounts");
      const header = await startPending(cx, { kind: "oauth", accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt }, accounts);
      return redirect("/?oauth=ok", [header, ["set-cookie", clearCookie("jbd_o")]]);
    } catch (error) {
      console.error("oauth callback failed:", error?.name, error?.code || "");
      return back(error instanceof OAuthError ? error.code : "failed");
    }
  },

  "POST /api/setup": async (cx) => {
    if (!cx.pending?.chosen) throw new Fail(409, "no_pending", "Connect your Cloudflare account first");
    const { password, confirm } = await body(cx);
    checkNewPassword(password, confirm);
    const accountId = cx.pending.chosen;
    const account = cx.pending.accounts.find((a) => a.id === accountId);
    const { session } = await cx.tenant(accountId, "create", { accountId, accountName: account.name, password, confirm, pending: pendingFor(cx), ip: cx.ip });
    await cx.lobby("noteTenant", accountId);
    await cx.lobby("dropPending", cx.pending.id);
    return json({ ok: true, accountName: account.name }, 200, await sessionCookies(cx, accountId, session));
  },

  "POST /api/login": async (cx) => {
    await cx.limit("login", 20);
    const data = await body(cx);
    const explicit = ACCOUNT_ID.test(String(data.accountId || "")) ? data.accountId : null;
    const accountId = explicit || cx.pending?.chosen || cx.remembered;
    if (!accountId) throw new Fail(400, "no_account", "Enter your Cloudflare account ID, or connect your Cloudflare account again");
    // One answer for "no such space" and "wrong password": the form does not reveal which accounts exist.
    if (!(await cx.tenant(accountId, "exists"))) throw new Fail(403, "wrong_password", "The password is not correct");
    const usePending = cx.pending?.chosen === accountId;
    const { session, accountName } = await cx.tenant(accountId, "login", { password: data.password, ip: cx.ip, pending: usePending ? pendingFor(cx) : null });
    if (usePending) await cx.lobby("dropPending", cx.pending.id);
    return json({ ok: true, accountName }, 200, await sessionCookies(cx, accountId, session));
  },

  "POST /api/reset": async (cx) => {
    if (!cx.pending?.chosen) throw new Fail(409, "no_pending", "Connect your Cloudflare account first");
    await cx.limit("login", 20);
    const { password, confirm } = await body(cx);
    const accountId = cx.pending.chosen;
    const { session, accountName } = await cx.tenant(accountId, "resetPassword", { password, confirm, pending: pendingFor(cx), ip: cx.ip });
    await cx.lobby("dropPending", cx.pending.id);
    return json({ ok: true, accountName }, 200, await sessionCookies(cx, accountId, session));
  },

  "POST /api/logout": async (cx) => {
    if (cx.session) await cx.tenant(cx.session.accountId, "logout", cx.session.sessionId);
    return json({ ok: true }, 200, [["set-cookie", clearCookie("jbd_s")]]);
  },

  "POST /api/forget": async () => json({ ok: true }, 200, [["set-cookie", clearCookie("jbd_r")], ["set-cookie", clearCookie("jbd_s")]]),

  "GET /api/panel": async (cx) => {
    const s = requireSession(cx);
    const [overview, release] = await Promise.all([cx.tenant(s.accountId, "overview"), cx.lobby("release")]);
    return json({ ...overview, sudo: s.sudo, release: { latest: release.latest, checkedAt: release.checkedAt, error: release.error }, oauth: !!oauthConfig(cx.env, cx.origin) });
  },

  "GET /api/panel/status": async (cx) => json(await cx.tenant(requireSession(cx).accountId, "status")),

  "GET /api/zones": async (cx) => json({ zones: await cx.tenant(requireSession(cx).accountId, "zones") }),

  "POST /api/preflight": async (cx) => {
    const s = requireSession(cx);
    const { workerName } = await body(cx);
    return json(await cx.tenant(s.accountId, "preflight", { workerName: String(workerName || "jb-router") }));
  },

  "POST /api/domain/check": async (cx) => {
    const s = requireSession(cx);
    const { zoneId, hostname, workerName } = await body(cx);
    return json(await cx.tenant(s.accountId, "inspect", { zoneId, hostname, workerName }));
  },

  "POST /api/confirm": async (cx) => {
    const s = requireSession(cx);
    const { password } = await body(cx);
    if (!password) throw new Fail(400, "bad_request", "Enter your password");
    await cx.tenant(s.accountId, "guard", { sessionId: s.sessionId, password, ip: cx.ip, action: "confirm" });
    return json({ ok: true });
  },

  "POST /api/deploy": async (cx) => {
    const s = requireSession(cx);
    const data = await body(cx);
    const kind = String(data.kind || "");
    await cx.tenant(s.accountId, "guard", { sessionId: s.sessionId, password: data.password, ip: cx.ip, action: kind || "deploy" });
    const { runId } = await cx.tenant(s.accountId, "start", { kind, mode: data.mode, zoneId: data.zoneId, hostname: data.hostname, workerName: data.workerName, adopt: data.adopt === true, ip: cx.ip });
    return json({ runId });
  },

  "POST /api/reveal": async (cx) => {
    const s = requireSession(cx);
    const { password } = await body(cx);
    await cx.tenant(s.accountId, "guard", { sessionId: s.sessionId, password, ip: cx.ip, action: "initial_password.show" });
    return json(await cx.tenant(s.accountId, "reveal", { ip: cx.ip }));
  },

  "POST /api/password": async (cx) => {
    const s = requireSession(cx);
    const { current, password, confirm } = await body(cx);
    await cx.tenant(s.accountId, "changePassword", { sessionId: s.sessionId, current, password, confirm, ip: cx.ip });
    return json({ ok: true });
  },

  "POST /api/connection/replace": async (cx) => {
    const s = requireSession(cx);
    const { password } = await body(cx);
    if (!cx.pending?.chosen) throw new Fail(409, "no_pending", "Connect your Cloudflare account first");
    if (cx.pending.chosen !== s.accountId) throw new Fail(409, "other_account", "The new connection is for another Cloudflare account");
    await cx.tenant(s.accountId, "guard", { sessionId: s.sessionId, password, ip: cx.ip, action: "connection.replace" });
    await cx.tenant(s.accountId, "replaceCredential", { pending: pendingFor(cx), ip: cx.ip });
    await cx.lobby("dropPending", cx.pending.id);
    return json({ ok: true }, 200, [["set-cookie", clearCookie("jbd_p")]]);
  },

  "POST /api/connection/disconnect": async (cx) => {
    const s = requireSession(cx);
    const { password } = await body(cx);
    await cx.tenant(s.accountId, "guard", { sessionId: s.sessionId, password, ip: cx.ip, action: "connection.remove" });
    return json(await cx.tenant(s.accountId, "disconnect", { ip: cx.ip }));
  },

  "POST /api/space/delete": async (cx) => {
    const s = requireSession(cx);
    const { password } = await body(cx);
    if (!password) throw new Fail(403, "reauth_required", "Enter your password to continue");
    await cx.tenant(s.accountId, "guard", { sessionId: s.sessionId, password, ip: cx.ip, action: "space.delete" });
    await cx.tenant(s.accountId, "destroy", { ip: cx.ip });
    await cx.lobby("forgetTenant", s.accountId);
    return json({ ok: true }, 200, [["set-cookie", clearCookie("jbd_s")], ["set-cookie", clearCookie("jbd_r")]]);
  },

  "POST /api/release/check": async (cx) => {
    requireSession(cx);
    await cx.limit("release", 6);
    const release = await cx.lobby("release", { force: true });
    return json({ latest: release.latest, checkedAt: release.checkedAt, error: release.error });
  },
};

const RUN_ROUTE = /^\/api\/runs\/([A-Za-z0-9_-]{6,24})(\/events)?$/;

async function handle(request, env, url) {
  const cx = await context(request, env, url);
  if (request.method !== "GET") {
    const problem = checkWrite(request, cx.origin);
    if (problem) return failure(403, "forbidden", "This request did not come from the Deployer's own page", { reason: problem });
  }
  const route = routes[`${request.method} ${url.pathname}`];
  if (route) return route(cx);

  const run = request.method === "GET" ? RUN_ROUTE.exec(url.pathname) : null;
  if (run) {
    const s = requireSession(cx);
    if (run[2]) return cx.tenantStub(s.accountId).fetch(new Request(`https://tenant/events/${run[1]}`));
    return json(await cx.tenant(s.accountId, "getRun", run[1]));
  }
  return failure(404, "not_found", "No such endpoint");
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // A token must never travel in clear text: plain HTTP is only allowed on a developer's own machine.
    if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname)) {
      url.protocol = "https:";
      return redirect(url.href, null, 308);
    }
    if (!url.pathname.startsWith("/api/")) {
      if (request.method !== "GET" && request.method !== "HEAD") return missingPage(url);
      const file = await env.ASSETS.fetch(request);
      if (file.status === 404) return missingPage(url);
      if (!(file.headers.get("content-type") || "").startsWith("text/html")) return file;
      // The page is always revalidated, and no-transform keeps anything between
      // the Worker and the browser from adding to it (injected scripts, rewriting).
      const page = new Response(file.body, file);
      page.headers.set("cache-control", "no-cache, no-transform");
      return page;
    }
    try {
      return await handle(request, env, url);
    } catch (error) {
      if (error instanceof Fail) return failure(error.status, error.code, error.message, error.extra);
      if (error instanceof ConfigError) return failure(503, "not_configured", "The Deployer is not set up yet");
      if (error instanceof CfError) {
        const status = error.kind === "auth" || error.kind === "permission" ? 400 : error.kind === "rate_limit" ? 429 : 502;
        return failure(status, `cloudflare_${error.kind}`, error.message, { cloudflare: true, ...(error.code ? { cfCode: error.code } : {}) });
      }
      console.error("request failed:", request.method, url.pathname, error?.name, String(error?.message).slice(0, 200));
      return failure(500, "internal", "Something went wrong on our side");
    }
  },
};
