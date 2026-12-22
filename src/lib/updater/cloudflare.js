/**
 * Thin client for the parts of the Cloudflare Workers API the updater needs.
 * These are the same documented calls `wrangler deploy`, `wrangler versions
 * upload` and `wrangler rollback` make:
 *
 *   GET  …/workers/scripts/{name}/deployments
 *   GET  …/workers/scripts/{name}/versions[/{id}]
 *   POST …/workers/scripts/{name}/assets-upload-session
 *   POST …/workers/assets/upload?base64=true
 *   POST …/workers/scripts/{name}/versions          (creates, does not deploy)
 *   POST …/workers/scripts/{name}/deployments       (routes traffic to a version)
 *
 * The API token is sent only to the Cloudflare API host and never appears in
 * errors, logs, run records or the audit trail.
 */
import { bytesToBase64 } from "./encoding.js";

export class CloudflareApiError extends Error {
  constructor(message, { status = 0, code = null, step = null } = {}) {
    super(message);
    this.name = "CloudflareApiError";
    this.status = status;
    this.code = code;
    this.step = step;
  }
}

const REQUEST_TIMEOUT_MS = 60_000;

function redact(text, config) {
  let out = String(text ?? "");
  if (config?.token) out = out.split(config.token).join("[redacted]");
  return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/g, "Bearer [redacted]").slice(0, 600);
}

function describeErrors(body, config) {
  const errors = Array.isArray(body?.errors) ? body.errors : [];
  if (!errors.length) return null;
  return redact(errors.map((e) => `${e.message || "error"}${e.code ? ` (code ${e.code})` : ""}`).join("; "), config);
}

/**
 * @param {object} config from getUpdaterConfig()
 * @param {string} method
 * @param {string} path below /accounts/{account_id}
 * @param {{ json?: any, form?: FormData, query?: Record<string,string>, bearer?: string, raw?: boolean, fetch?: typeof fetch }} [options]
 */
export async function cfRequest(config, method, path, options = {}) {
  const doFetch = options.fetch || config.fetch || fetch;
  const url = new URL(`${config.cloudflareApi}/accounts/${config.accountId}${path}`);
  for (const [key, value] of Object.entries(options.query || {})) url.searchParams.set(key, value);

  const headers = { authorization: `Bearer ${options.bearer || config.token}`, "user-agent": config.userAgent || "JB-Router" };
  let body;
  if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.form) {
    body = options.form;
  }

  let response;
  try {
    response = await doFetch(url.toString(), { method, headers, body, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new CloudflareApiError(`Cloudflare API is unreachable (${error?.name === "TimeoutError" ? "timeout" : redact(error?.message, config) || "network error"})`);
  }
  if (options.raw) {
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new CloudflareApiError(`Cloudflare API answered ${response.status}: ${redact(text, config).slice(0, 200)}`, { status: response.status });
    }
    return response;
  }
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok || parsed?.success === false) {
    const detail = describeErrors(parsed, config) || redact(text, config).slice(0, 200) || "no details";
    const code = parsed?.errors?.[0]?.code ?? null;
    let hint = "";
    if (response.status === 401 || response.status === 403 || code === 10000) hint = " — the deploy token is invalid, expired, or lacks the \"Workers Scripts: Edit\" permission for this account";
    else if (response.status === 404 || code === 10007) hint = " — the Worker name or account id does not match this deployment";
    throw new CloudflareApiError(`Cloudflare API answered ${response.status}: ${detail}${hint}`, { status: response.status, code });
  }
  return { result: parsed?.result ?? null, status: response.status, body: parsed };
}

const scriptPath = (config) => `/workers/scripts/${encodeURIComponent(config.scriptName)}`;

/** Newest first. */
export async function listDeployments(config) {
  const { result } = await cfRequest(config, "GET", `${scriptPath(config)}/deployments`);
  const list = Array.isArray(result?.deployments) ? result.deployments : [];
  return list.map((d) => ({
    id: d.id,
    createdOn: d.created_on || null,
    source: d.source || null,
    message: d.annotations?.["workers/message"] || null,
    triggeredBy: d.annotations?.["workers/triggered_by"] || null,
    versions: (d.versions || []).map((v) => ({ versionId: v.version_id, percentage: v.percentage })),
  }));
}

/** The version that currently receives all traffic, or null during a split rollout. */
export function activeVersionId(deployments) {
  const latest = deployments[0];
  if (!latest) return null;
  const full = latest.versions.find((v) => v.percentage === 100);
  return full ? full.versionId : null;
}

function mapVersion(v) {
  return {
    id: v.id,
    number: v.number ?? null,
    createdOn: v.metadata?.created_on || null,
    source: v.metadata?.source || null,
    triggeredBy: v.annotations?.["workers/triggered_by"] || null,
    message: v.annotations?.["workers/message"] || null,
    tag: v.annotations?.["workers/tag"] || null,
  };
}

/** Newest first. Author e-mail addresses are dropped on purpose. */
export async function listVersions(config, perPage = 50) {
  const { result } = await cfRequest(config, "GET", `${scriptPath(config)}/versions`, { query: { per_page: String(perPage) } });
  const items = Array.isArray(result?.items) ? result.items : [];
  return items.map(mapVersion).sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
}

export async function getVersion(config, versionId) {
  const { result } = await cfRequest(config, "GET", `${scriptPath(config)}/versions/${encodeURIComponent(versionId)}`);
  const runtime = result?.resources?.script_runtime || {};
  return {
    ...mapVersion(result || {}),
    migrationTag: runtime.migration_tag ?? null,
    compatibilityDate: runtime.compatibility_date ?? null,
    compatibilityFlags: runtime.compatibility_flags || [],
    handlers: result?.resources?.script?.handlers || [],
    // Secret values are never returned by Cloudflare; only names and types are.
    bindings: (result?.resources?.bindings || []).map((b) => ({
      name: b.name,
      type: b.type,
      ...(b.type === "plain_text" ? { text: b.text } : {}),
      ...(b.type === "durable_object_namespace" ? { className: b.class_name, namespaceId: b.namespace_id } : {}),
    })),
  };
}

/**
 * Step 1 of a static-assets upload: tell Cloudflare which files the version
 * needs. It answers with the files it does not have yet.
 * @param {Record<string, { hash: string, size: number }>} manifest
 */
export async function createAssetsUploadSession(config, manifest) {
  const { result } = await cfRequest(config, "POST", `${scriptPath(config)}/assets-upload-session`, { json: { manifest } });
  return { jwt: result?.jwt || null, buckets: Array.isArray(result?.buckets) ? result.buckets : [] };
}

/**
 * Step 2: upload one bucket of files (base64, multipart). The last bucket's
 * response carries the completion token.
 * @param {{ hash: string, contentType: string, bytes: Uint8Array }[]} files
 */
export async function uploadAssetBucket(config, sessionJwt, files) {
  const form = new FormData();
  for (const file of files) {
    form.append(file.hash, new File([bytesToBase64(file.bytes)], file.hash, { type: file.contentType || "application/null" }), file.hash);
  }
  const { result, status } = await cfRequest(config, "POST", `/workers/assets/upload`, { form, query: { base64: "true" }, bearer: sessionJwt });
  return { status, jwt: result?.jwt || null };
}

/**
 * Step 3: create a version (not yet deployed). `bindings_inherit=strict` makes
 * Cloudflare refuse the upload if an inherited binding cannot be resolved, so a
 * secret can never be dropped silently.
 */
export async function createVersion(config, { metadata, modules }) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  for (const module of modules) {
    form.append(module.name, new File([module.bytes], module.name, { type: module.contentType }), module.name);
  }
  const { result } = await cfRequest(config, "POST", `${scriptPath(config)}/versions`, { form, query: { bindings_inherit: "strict" } });
  if (!result?.id) throw new CloudflareApiError("Cloudflare accepted the upload but returned no version id");
  return { id: result.id, number: result.number ?? null, startupTimeMs: result.startup_time_ms ?? null };
}

/** Sends 100% of traffic to one stored version. Used for updates and rollbacks alike. */
/** Cloudflare refuses to make an older version live when secrets changed after it, unless forced. */
export const SECRETS_CHANGED_CODE = 10220;

/**
 * @param {{ versionId: string, message: string, codeUpdateStrategy?: object|null, force?: boolean }} input
 *   `force` accepts that the version comes back with the secrets it had when it was created.
 */
export async function createDeployment(config, { versionId, message, codeUpdateStrategy, force = false }) {
  const { result } = await cfRequest(config, "POST", `${scriptPath(config)}/deployments`, {
    ...(force ? { query: { force: "true" } } : {}),
    json: {
      strategy: "percentage",
      versions: [{ version_id: versionId, percentage: 100 }],
      annotations: { "workers/message": String(message || "").slice(0, 100) },
      ...(codeUpdateStrategy ? { code_update_strategy: codeUpdateStrategy } : {}),
    },
  });
  return { id: result?.id || null };
}

/** Marker put on deployments the updater makes, so the edge watchdog can recognise them. */
export function deploymentMessage(kind, runId, fromVersionId) {
  return `jb-updater:${kind}:${runId}:${fromVersionId || "none"}`;
}

export function parseDeploymentMessage(message) {
  const match = /^jb-updater:(update|rollback|auto-rollback|watchdog):([0-9a-f]{6,32}):([0-9a-f-]{36}|none)$/.exec(String(message || ""));
  return match ? { kind: match[1], runId: match[2], fromVersionId: match[3] === "none" ? null : match[3] } : null;
}
