/**
 * Outbound fetch for the routing engine — Cloudflare Workers edition.
 *
 * The desktop engine tunes undici agents (keep-alive TTLs, TLS curves, custom
 * dispatchers, MITM DNS bypass). None of that exists — or is needed — on
 * Workers, where Cloudflare's edge owns the connection pool. What remains:
 *
 *  • per-connection / pool / global outbound proxy → HTTP-CONNECT or SOCKS5
 *    tunnel over `cloudflare:sockets` (see ./socketProxy.js)
 *  • relay mode (`vercelRelayUrl`) → plain HTTPS hop, unchanged
 *  • `strictProxy` → never fall back to a direct connection
 *  • Claude CLI version refresh for the claude-cli user-agent
 *
 * TLS-fingerprint adapters (`directFetch`, wreq-js) cannot run here and are
 * ignored: requests leave with Cloudflare's own TLS stack.
 */
import {
  STALE_SOCKET_ERROR_CODES,
  NON_STALE_SOCKET_ERROR_CODES,
  STALE_SOCKET_ERROR_SUBSTRINGS,
} from "../config/runtimeConfig.js";
import { dbg } from "./debugLog.js";
import { ensureClaudeCliVersion, applyClaudeCliVersion } from "./claudeCliVersion.js";
import { fetchViaProxy, isSupportedProxyUrl } from "./socketProxy.js";

// Capture the platform fetch exactly once, before the global is patched below.
const NATIVE_FETCH_KEY = "__JB_ROUTER_NATIVE_FETCH__";
if (!globalThis[NATIVE_FETCH_KEY]) globalThis[NATIVE_FETCH_KEY] = globalThis.fetch.bind(globalThis);
const nativeFetch = globalThis[NATIVE_FETCH_KEY];

// Engine-only request options that the platform fetch must never see.
const ENGINE_ONLY_OPTIONS = ["dispatcher", "directFetch", "proxyUrl", "strictTls", "forceFreshSocket"];

const CLAUDE_UA_PROBE = /claude-cli\/\d/;
function hasClaudeCliHeader(headers) {
  if (!headers) return false;
  const values = headers instanceof Headers ? [...headers.values()] : Array.isArray(headers) ? headers.map((h) => h[1]) : Object.values(headers);
  return values.some((v) => typeof v === "string" && CLAUDE_UA_PROBE.test(v));
}

function toNativeOptions(options) {
  if (!options || typeof options !== "object") return options;
  let clean = options;
  for (const key of ENGINE_ONLY_OPTIONS) {
    if (key in clean) {
      if (clean === options) clean = { ...options };
      delete clean[key];
    }
  }
  return clean;
}

function rawFetch(url, options) {
  return nativeFetch(url, toNativeOptions(options));
}

export function resetDirectDispatchersForTests() {}

export function isStaleSocketError(error) {
  if (!error || error.name === "AbortError") return false;
  const code = error?.cause?.code || error?.code || "";
  if (NON_STALE_SOCKET_ERROR_CODES.has(code)) return false;
  if (STALE_SOCKET_ERROR_CODES.has(code)) return true;
  const msg = `${error?.message || ""} ${error?.cause?.message || ""}`.toLowerCase();
  return STALE_SOCKET_ERROR_SUBSTRINGS.some((sub) => msg.includes(sub));
}

function normalizeString(value) {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

/** scheme://host:port only — never credentials. */
function safeProxyHost(proxyUrl) {
  try {
    const parsed = new URL(String(proxyUrl));
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch {
    return "unparseable-proxy-url";
  }
}

/** Destination host only, never the full URL (which may carry a query/path). */
function safeTargetHost(url) {
  try {
    return new URL(typeof url === "string" ? url : url.toString()).host;
  } catch {
    return "unparseable-url";
  }
}

function shouldBypassByNoProxy(targetUrl, noProxyValue) {
  const noProxy = normalizeString(noProxyValue);
  if (!noProxy) return false;

  let hostname;
  try { hostname = new URL(targetUrl).hostname.toLowerCase(); } catch { return false; }
  const patterns = noProxy.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean);

  return patterns.some((pattern) => {
    if (pattern === "*") return true;
    if (pattern.startsWith(".")) return hostname.endsWith(pattern) || hostname === pattern.slice(1);
    return hostname === pattern || hostname.endsWith(`.${pattern}`);
  });
}

/**
 * Get proxy URL from environment
 */
function getEnvProxyUrl(targetUrl) {
  const noProxy = process.env.NO_PROXY || process.env.no_proxy;
  if (shouldBypassByNoProxy(targetUrl, noProxy)) return null;

  let protocol;
  try { protocol = new URL(targetUrl).protocol; } catch { return null; }

  if (protocol === "https:") {
    return process.env.HTTPS_PROXY || process.env.https_proxy ||
      process.env.ALL_PROXY || process.env.all_proxy;
  }

  return process.env.HTTP_PROXY || process.env.http_proxy ||
    process.env.ALL_PROXY || process.env.all_proxy;
}

/**
 * Normalize proxy URL (allow host:port)
 */
function normalizeProxyUrl(proxyUrl) {
  const normalizedInput = normalizeString(proxyUrl);
  if (!normalizedInput) return null;
  try {
    new URL(normalizedInput);
    return normalizedInput;
  } catch {
    return `http://${normalizedInput}`;
  }
}

export function resolveConnectionProxyUrl(targetUrl, proxyOptions) {
  const enabled = proxyOptions?.enabled === true || proxyOptions?.connectionProxyEnabled === true;
  if (!enabled) return null;

  const proxyUrlRaw = normalizeString(proxyOptions?.url ?? proxyOptions?.connectionProxyUrl);
  if (!proxyUrlRaw) return null;

  const noProxy = normalizeString(proxyOptions?.noProxy ?? proxyOptions?.connectionNoProxy);
  if (noProxy && shouldBypassByNoProxy(targetUrl, noProxy)) return null;

  return normalizeProxyUrl(proxyUrlRaw);
}

// Kept for API compatibility with the desktop engine: Workers has no dispatchers.
export function getDirectDispatcher() {
  return Promise.resolve(undefined);
}
export function getFreshRetryDispatcher() {
  return Promise.resolve(undefined);
}

async function fetchThroughProxy(url, options, proxyUrl) {
  const targetUrl = typeof url === "string" ? url : url.toString();
  if (!isSupportedProxyUrl(proxyUrl)) {
    throw new Error(`Unsupported proxy URL scheme (${safeProxyHost(proxyUrl)}); use http:// or socks5://`);
  }
  const res = await fetchViaProxy(targetUrl, toNativeOptions(options), proxyUrl);
  dbg("PROXY", `PROXY ROUTING | ${safeTargetHost(targetUrl)} | proxy=${safeProxyHost(proxyUrl)} | status=${res.status}`);
  return res;
}

export async function proxyAwareFetch(url, options = {}, proxyOptions = null) {
  // Keep the spoofed Claude Code version current (new models require a minimum CLI version).
  // Refresh in the background so an unreachable npm registry never delays the chat path.
  if (hasClaudeCliHeader(options?.headers)) {
    void ensureClaudeCliVersion(rawFetch);
    options = { ...options, headers: applyClaudeCliVersion(options.headers) };
  }
  // Request objects carry their own URL/body; only string/URL targets can be proxied.
  if (typeof url !== "string" && !(url instanceof URL)) return rawFetch(url, options);
  const targetUrl = typeof url === "string" ? url : url.toString();

  // Relay mode: forward the request to a relay endpoint via headers.
  const vercelRelayUrl = normalizeString(proxyOptions?.vercelRelayUrl);
  if (vercelRelayUrl) {
    const parsed = new URL(targetUrl);
    const baseHeaders = options.headers instanceof Headers
      ? Object.fromEntries(options.headers.entries())
      : { ...(options.headers || {}) };
    const relayHeaders = {
      ...baseHeaders,
      "x-relay-target": `${parsed.protocol}//${parsed.host}`,
      "x-relay-path": `${parsed.pathname}${parsed.search}`,
    };
    return rawFetch(vercelRelayUrl, { ...options, headers: relayHeaders });
  }

  const connectionProxyUrl = resolveConnectionProxyUrl(targetUrl, proxyOptions);
  const envProxyUrl = connectionProxyUrl ? null : normalizeProxyUrl(getEnvProxyUrl(targetUrl));
  const proxyUrl = connectionProxyUrl || envProxyUrl;

  if (proxyUrl) {
    try {
      return await fetchThroughProxy(targetUrl, options, proxyUrl);
    } catch (proxyError) {
      if (options?.signal?.aborted) throw proxyError;
      if (proxyOptions?.strictProxy === true) {
        throw new Error(`[ProxyFetch] Proxy required but failed (strictProxy=true): ${proxyError.message}`);
      }
      // A consumed stream body cannot be replayed on the direct path.
      if (options?.body && typeof options.body.getReader === "function") throw proxyError;
      console.warn(`[ProxyFetch] Proxy failed, falling back to direct: ${proxyError.message}`);
      return rawFetch(targetUrl, options);
    }
  }

  // Strict mode means "never leave over the direct route". Reaching here with a
  // proxy intended but unresolved (inactive/empty pool) must fail, not leak.
  const proxyIntended = proxyOptions?.proxyPoolId
    || proxyOptions?.enabled === true
    || proxyOptions?.connectionProxyEnabled === true
    || !!normalizeString(proxyOptions?.url ?? proxyOptions?.connectionProxyUrl);
  if (proxyOptions?.strictProxy === true && proxyIntended) {
    throw new Error("[ProxyFetch] Proxy required but none resolved (strictProxy=true)");
  }

  return rawFetch(targetUrl, options);
}

/**
 * Global fetch with outbound-proxy support (Settings → Outbound proxy).
 * Direct requests go straight to the platform fetch.
 */
async function patchedFetch(url, options) {
  if (!hasGlobalProxyConfigured()) return nativeFetch(url, toNativeOptions(options));
  return proxyAwareFetch(url, options || {}, null);
}

function hasGlobalProxyConfigured() {
  const env = globalThis.process?.env;
  if (!env) return false;
  return !!(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy);
}

// Idempotency guard — only patch once to avoid wrapping multiple times
if (globalThis.fetch !== patchedFetch && !globalThis.fetch?.__jbPatched) {
  patchedFetch.__jbPatched = true;
  globalThis.fetch = patchedFetch;
}

export { nativeFetch };
export default patchedFetch;
