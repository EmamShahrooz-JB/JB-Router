// Request-stage debug logging — Cloudflare Workers edition.
//
// The desktop engine writes one folder of JSON files per request. A Worker has
// no disk, so when ENABLE_REQUEST_LOGS=true each translation stage is emitted
// as ONE structured console line instead; Workers Logs / `wrangler tail` index
// them and they can be filtered by `session`.
//
// Credentials are ALWAYS masked and bodies are size-capped: these lines leave
// the isolate, so they must never carry a usable secret.

const MAX_BODY_CHARS = 8000;
const SENSITIVE_HEADER = /authorization|api-key|apikey|cookie|token|secret|password|session|credential/i;
const SENSITIVE_FIELD = /^(access_?token|refresh_?token|id_?token|api_?key|apikey|authorization|password|secret|client_secret|cookie)$/i;

function isLoggingEnabled() {
  const fromRuntime = globalThis.__JB_ROUTER_RUNTIME__?.env?.ENABLE_REQUEST_LOGS;
  const value = fromRuntime ?? (typeof process !== "undefined" ? process.env?.ENABLE_REQUEST_LOGS : undefined);
  return String(value || "").toLowerCase() === "true";
}

function maskValue(value) {
  const text = String(value ?? "");
  if (text.length <= 12) return "***";
  return `${text.slice(0, 6)}…${text.slice(-4)} (${text.length} chars)`;
}

function maskSensitiveHeaders(headers) {
  if (!headers) return {};
  const source = typeof headers.entries === "function" ? Object.fromEntries(headers.entries()) : headers;
  const masked = {};
  for (const [key, value] of Object.entries(source)) {
    masked[key] = SENSITIVE_HEADER.test(key) ? maskValue(value) : value;
  }
  return masked;
}

function redactBody(value, depth = 0) {
  if (value === null || typeof value !== "object" || depth > 6) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactBody(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_FIELD.test(key) && typeof item === "string" ? maskValue(item) : redactBody(item, depth + 1);
  }
  return out;
}

function serializeBody(body) {
  if (body === undefined || body === null) return null;
  let text;
  try {
    text = typeof body === "string" ? body : JSON.stringify(redactBody(body));
  } catch {
    text = "[unserializable body]";
  }
  return text.length > MAX_BODY_CHARS ? `${text.slice(0, MAX_BODY_CHARS)}… [truncated ${text.length - MAX_BODY_CHARS} chars]` : text;
}

function emit(session, stage, payload) {
  try {
    console.log(JSON.stringify({ tag: "request-log", session, stage, at: new Date().toISOString(), ...payload }));
  } catch {}
}

// No-op logger when logging is disabled
function createNoOpLogger() {
  return {
    sessionPath: null,
    logClientRawRequest() {},
    logRawRequest() {},
    logOpenAIRequest() {},
    logTargetRequest() {},
    logProviderResponse() {},
    appendProviderChunk() {},
    appendOpenAIChunk() {},
    logConvertedResponse() {},
    appendConvertedChunk() {},
    logError() {},
  };
}

function safeUrl(url) {
  try {
    const parsed = new URL(String(url));
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_HEADER.test(key) || key.toLowerCase() === "key") parsed.searchParams.set(key, "***");
    }
    return parsed.toString();
  } catch {
    return "[invalid url]";
  }
}

/**
 * Create a log session and return logger functions.
 * @param {string} sourceFormat - Source format from client (claude, openai, etc.)
 * @param {string} targetFormat - Target format to provider
 * @param {string} model - Model name
 */
export async function createRequestLogger(sourceFormat, targetFormat, model) {
  if (!isLoggingEnabled()) return createNoOpLogger();

  const session = `${sourceFormat}_${targetFormat}_${String(model || "unknown").replace(/[^\w.-]+/g, "-")}_${crypto.randomUUID().slice(0, 8)}`;
  // Streaming chunks are summarised (count + bytes), not logged one by one.
  const streams = { provider: { chunks: 0, chars: 0 }, openai: { chunks: 0, chars: 0 }, client: { chunks: 0, chars: 0 } };
  const count = (name, chunk) => {
    streams[name].chunks += 1;
    streams[name].chars += typeof chunk === "string" ? chunk.length : chunk?.byteLength || 0;
  };

  return {
    get sessionPath() {
      return session;
    },
    logClientRawRequest(endpoint, body, headers = {}) {
      emit(session, "1_req_client", { endpoint, headers: maskSensitiveHeaders(headers), body: serializeBody(body) });
    },
    logRawRequest(body, headers = {}) {
      emit(session, "2_req_source", { headers: maskSensitiveHeaders(headers), body: serializeBody(body) });
    },
    logOpenAIRequest(body) {
      emit(session, "3_req_openai", { body: serializeBody(body) });
    },
    logTargetRequest(url, headers, body) {
      emit(session, "4_req_target", { url: safeUrl(url), headers: maskSensitiveHeaders(headers), body: serializeBody(body) });
    },
    logProviderResponse(status, statusText, headers, body) {
      emit(session, "5_res_provider", { status, statusText, headers: maskSensitiveHeaders(headers), body: serializeBody(body) });
    },
    appendProviderChunk(chunk) {
      count("provider", chunk);
    },
    appendOpenAIChunk(chunk) {
      count("openai", chunk);
    },
    logConvertedResponse(body) {
      emit(session, "7_res_client", { body: serializeBody(body), streams });
    },
    appendConvertedChunk(chunk) {
      count("client", chunk);
    },
    logError(error, requestBody = null) {
      emit(session, "6_error", { error: error?.message || String(error), body: serializeBody(requestBody), streams });
    },
  };
}

// Legacy functions for backward compatibility
export function logRequest() {}
export function logResponse() {}
export function logError(provider, { error, url, model } = {}) {
  if (!isLoggingEnabled()) return;
  emit(`provider-error_${provider}`, "provider_error", {
    provider,
    model,
    url: url ? safeUrl(url) : null,
    error: error?.message || String(error),
  });
}
