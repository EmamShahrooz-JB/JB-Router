/**
 * The Cloudflare API calls the Deployer makes, and nothing else. They are the
 * documented calls that `wrangler deploy` makes:
 *
 *   GET  /accounts                                          which accounts the credential can see
 *   GET  /accounts/{a}/workers/scripts                      existing Workers and their migration tag
 *   GET  /accounts/{a}/workers/subdomain                    the account's workers.dev name
 *   GET  /accounts/{a}/workers/scripts/{n}/settings         bindings of an existing Worker
 *   POST /accounts/{a}/workers/scripts/{n}/assets-upload-session, POST /accounts/{a}/workers/assets/upload
 *   PUT  /accounts/{a}/workers/scripts/{n}                  upload and deploy
 *   PUT  /accounts/{a}/workers/scripts/{n}/schedules        cron triggers
 *   POST /accounts/{a}/workers/scripts/{n}/subdomain        workers.dev on or off
 *   GET/PUT/DELETE /accounts/{a}/workers/domains            custom domains
 *   GET  /zones, /zones/{z}, /zones/{z}/dns_records         only when a custom domain is chosen
 *
 * The credential goes to the Cloudflare API host only and is cut out of every
 * error text before it can reach a log, a run record or the browser.
 */
export const CF_API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 60_000;

export class CfError extends Error {
  /** @param {{ status?: number, code?: number|null, kind?: string }} [info] */
  constructor(message, { status = 0, code = null, kind = "cloudflare" } = {}) {
    super(message);
    this.name = "CfError";
    this.status = status;
    this.code = code;
    this.kind = kind;
  }
}

function redact(text, conn) {
  let out = String(text ?? "");
  if (conn?.token) out = out.split(conn.token).join("[redacted]");
  return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/g, "Bearer [redacted]").slice(0, 500);
}

function classify(status, code) {
  if (status === 401 || code === 1000 || code === 6003 || code === 9106 || code === 9107) return "auth";
  if (status === 403 || code === 10000 || code === 9109) return "permission";
  if (status === 404 || code === 10007) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limit";
  return "cloudflare";
}

/**
 * @param {{ token: string, fetch?: typeof fetch, api?: string }} conn
 * @param {string} method
 * @param {string} path below the API root, e.g. "/accounts/…"
 * @param {{ json?: any, form?: FormData, query?: Record<string,string>, bearer?: string }} [options]
 */
export async function cf(conn, method, path, options = {}) {
  const doFetch = conn.fetch || fetch;
  const url = new URL(`${conn.api || CF_API}${path}`);
  for (const [key, value] of Object.entries(options.query || {})) url.searchParams.set(key, value);
  const headers = { authorization: `Bearer ${options.bearer || conn.token}`, "user-agent": "JB-Router-Deployer" };
  let body;
  if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.form) body = options.form;

  let response;
  try {
    response = await doFetch(url.toString(), { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new CfError(`Cloudflare API is unreachable (${error?.name === "TimeoutError" ? "timeout" : redact(error?.message, conn) || "network error"})`, { kind: "network" });
  }
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok || parsed?.success === false) {
    const errors = Array.isArray(parsed?.errors) ? parsed.errors : [];
    const code = errors[0]?.code ?? null;
    const detail = errors.length ? errors.map((e) => `${e.message || "error"}${e.code ? ` (code ${e.code})` : ""}`).join("; ") : text.slice(0, 200) || "no details";
    throw new CfError(redact(detail, conn), { status: response.status, code, kind: classify(response.status, code) });
  }
  return { result: parsed?.result ?? null, info: parsed?.result_info ?? null, status: response.status };
}

async function pages(conn, path, query = {}, limit = 10) {
  const out = [];
  for (let page = 1; page <= limit; page++) {
    const { result, info } = await cf(conn, "GET", path, { query: { ...query, per_page: "50", page: String(page) } });
    out.push(...(Array.isArray(result) ? result : []));
    if (!info || !(info.total_pages > page)) break;
  }
  return out;
}

const script = (account, name) => `/accounts/${account}/workers/scripts/${encodeURIComponent(name)}`;

export async function listAccounts(conn) {
  return (await pages(conn, "/accounts", {}, 4)).map((a) => ({ id: a.id, name: String(a.name || "").slice(0, 120) }));
}

/** Status and expiry of an API token. User tokens and account-owned tokens have different endpoints. */
export async function verifyToken(conn, accountId = null) {
  try {
    const { result } = await cf(conn, "GET", "/user/tokens/verify");
    return { status: result?.status || "unknown", expiresOn: result?.expires_on || null, owner: "user" };
  } catch (error) {
    if (!accountId) throw error;
    const { result } = await cf(conn, "GET", `/accounts/${accountId}/tokens/verify`);
    return { status: result?.status || "unknown", expiresOn: result?.expires_on || null, owner: "account" };
  }
}

export async function listScripts(conn, account) {
  const { result } = await cf(conn, "GET", `/accounts/${account}/workers/scripts`);
  return (Array.isArray(result) ? result : []).map((s) => ({ name: s.id, migrationTag: s.migration_tag || null, modifiedOn: s.modified_on || null, hasAssets: !!s.has_assets }));
}

/** The account's workers.dev name, or null when none was ever registered. */
export async function getSubdomain(conn, account) {
  try {
    const { result } = await cf(conn, "GET", `/accounts/${account}/workers/subdomain`);
    return result?.subdomain || null;
  } catch (error) {
    if (error.kind === "not_found") return null;
    throw error;
  }
}

/** Secret values are never returned by Cloudflare; only names and types are. */
export async function getScriptSettings(conn, account, name) {
  const { result } = await cf(conn, "GET", `${script(account, name)}/settings`);
  return {
    compatibilityDate: result?.compatibility_date || null,
    bindings: (result?.bindings || []).map((b) => ({
      name: b.name,
      type: b.type,
      ...(b.type === "plain_text" ? { text: b.text } : {}),
      ...(b.type === "durable_object_namespace" ? { className: b.class_name } : {}),
    })),
  };
}

export async function createAssetsSession(conn, account, name, manifest) {
  const { result } = await cf(conn, "POST", `${script(account, name)}/assets-upload-session`, { json: { manifest } });
  return { jwt: result?.jwt || null, buckets: Array.isArray(result?.buckets) ? result.buckets : [] };
}

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** @param {{ hash: string, contentType: string, bytes: Uint8Array }[]} files */
export async function uploadAssetBucket(conn, account, sessionJwt, files) {
  const form = new FormData();
  for (const file of files) form.append(file.hash, new File([toBase64(file.bytes)], file.hash, { type: file.contentType || "application/null" }), file.hash);
  const { result } = await cf(conn, "POST", `/accounts/${account}/workers/assets/upload`, { form, query: { base64: "true" }, bearer: sessionJwt });
  return { jwt: result?.jwt || null };
}

/** Uploads the Worker and makes it live, as `wrangler deploy` does. */
export async function putScript(conn, account, name, { metadata, modules }) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  for (const module of modules) form.append(module.name, new File([module.bytes], module.name, { type: module.contentType }), module.name);
  const { result } = await cf(conn, "PUT", script(account, name), { form });
  return { startupTimeMs: result?.startup_time_ms ?? null, modifiedOn: result?.modified_on || null };
}

export async function putSchedules(conn, account, name, crons) {
  await cf(conn, "PUT", `${script(account, name)}/schedules`, { json: crons.map((cron) => ({ cron })) });
}

export async function setWorkersDev(conn, account, name, enabled) {
  await cf(conn, "POST", `${script(account, name)}/subdomain`, { json: { enabled, previews_enabled: false } });
}

export async function getWorkersDev(conn, account, name) {
  const { result } = await cf(conn, "GET", `${script(account, name)}/subdomain`);
  return !!result?.enabled;
}

export async function listZones(conn, account) {
  return (await pages(conn, "/zones", { "account.id": account })).map(mapZone);
}

function mapZone(z) {
  return { id: z.id, name: z.name, status: z.status, paused: !!z.paused, type: z.type || "full", accountId: z.account?.id || null };
}

export async function getZone(conn, zoneId) {
  const { result } = await cf(conn, "GET", `/zones/${zoneId}`);
  return mapZone(result || {});
}

export async function dnsRecords(conn, zoneId, hostname) {
  const list = await pages(conn, `/zones/${zoneId}/dns_records`, { name: hostname }, 2);
  return list.map((r) => ({ id: r.id, type: r.type, name: r.name, content: String(r.content || "").slice(0, 120), proxied: !!r.proxied, worker: !!r.meta?.origin_worker_id }));
}

function mapDomain(d) {
  return { id: d.id, hostname: d.hostname, service: d.service, zoneId: d.zone_id, zoneName: d.zone_name };
}

export async function listDomains(conn, account, query = {}) {
  const { result } = await cf(conn, "GET", `/accounts/${account}/workers/domains`, { query });
  return (Array.isArray(result) ? result : []).map(mapDomain);
}

export async function attachDomain(conn, account, { hostname, service, zoneId }) {
  const { result } = await cf(conn, "PUT", `/accounts/${account}/workers/domains`, { json: { hostname, service, zone_id: zoneId, environment: "production" } });
  return mapDomain(result || {});
}

export async function detachDomain(conn, account, domainId) {
  await cf(conn, "DELETE", `/accounts/${account}/workers/domains/${domainId}`);
}

export async function listDeployments(conn, account, name) {
  const { result } = await cf(conn, "GET", `${script(account, name)}/deployments`);
  return (result?.deployments || []).map((d) => ({ id: d.id, createdOn: d.created_on || null, message: d.annotations?.["workers/message"] || null, versionId: d.versions?.[0]?.version_id || null }));
}
