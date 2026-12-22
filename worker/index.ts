/**
 * JB-Router — edge entry Worker.
 *
 * Responsibilities (kept deliberately tiny so it stays inside the CPU budget
 * of every Workers plan):
 *   1. Normalise gateway paths (/v1/* → /api/v1/*, …).
 *   2. Strip spoofable internal headers and stamp trustworthy client metadata.
 *   3. Stream the request to the RouterCore Durable Object and stream the
 *      response back (no buffering, no body parsing).
 *
 * Static dashboard assets never reach this script: see `assets.run_worker_first`
 * in wrangler.jsonc.
 */
import {
  CORE_INSTANCE_NAME,
  HEADER_CLIENT_IP,
  HEADER_COLO,
  HEADER_COUNTRY,
  HEADER_ORIGINAL_PATH,
  INTERNAL_HEADER_PREFIX,
  type Env,
} from "./env";
import { applyApiSecurityHeaders, jsonError, arrivedOverPlainHttp, requireHttps } from "./http";
import { rewriteGatewayPath } from "./rewrites";
import { investigate } from "./watchdog";

export { RouterCore } from "./core";

function coreStub(env: Env): DurableObjectStub {
  return env.ROUTER_CORE.get(env.ROUTER_CORE.idFromName(CORE_INSTANCE_NAME));
}

function buildCoreRequest(request: Request, url: URL, originalPath: string): Request {
  const headers = new Headers(request.headers);
  // Clients must never be able to supply our internal trust headers.
  for (const name of [...headers.keys()]) {
    if (name.toLowerCase().startsWith(INTERNAL_HEADER_PREFIX)) headers.delete(name);
  }
  const cf = (request as Request & { cf?: IncomingRequestCfProperties }).cf;
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) headers.set(HEADER_CLIENT_IP, ip);
  if (cf?.colo) headers.set(HEADER_COLO, String(cf.colo));
  if (cf?.country) headers.set(HEADER_COUNTRY, String(cf.country));
  headers.set(HEADER_ORIGINAL_PATH, originalPath);

  return new Request(url.toString(), {
    method: request.method,
    headers,
    body: request.body,
    redirect: "manual",
    signal: request.signal,
    // Required by workerd when forwarding a streaming body.
    ...(request.body ? { duplex: "half" } : {}),
  } as RequestInit);
}

/** Minimal liveness probe of RouterCore, used by the watchdog. */
function coreProbe(env: Env): () => Promise<boolean> {
  return async () => {
    const response = await coreStub(env).fetch(new Request("https://jb-router.internal/api/health", { headers: { [HEADER_ORIGINAL_PATH]: "/api/health" } }));
    await response.body?.cancel();
    return response.status === 200;
  };
}

const SKILL_URL_TOKEN = "__JB_ROUTER_URL__";

/**
 * Agent skills are Markdown files in the static assets. They tell an AI agent
 * how to call this router, so they must contain this deployment's own URL;
 * it is filled in here because it is not known at build time.
 */
async function serveSkill(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return applyApiSecurityHeaders(jsonError(405, "Method not allowed", "method_not_allowed"));
  }
  const asset = await env.ASSETS.fetch(new Request(url.toString(), { method: "GET" }));
  const type = asset.headers.get("content-type") || "";
  // A missing file falls through to the SPA shell (text/html): report 404 instead.
  if (!asset.ok || type.includes("text/html")) {
    await asset.body?.cancel();
    return applyApiSecurityHeaders(jsonError(404, "Skill not found", "not_found"));
  }
  const text = (await asset.text()).replaceAll(SKILL_URL_TOKEN, url.origin);
  return new Response(request.method === "HEAD" ? null : text, {
    status: 200,
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
      "access-control-allow-origin": "*",
    },
  });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    // Passwords and API keys must never travel unencrypted.
    if (arrivedOverPlainHttp(request)) return applyApiSecurityHeaders(requireHttps(request, url));
    const originalPath = url.pathname;
    if (originalPath.startsWith("/skills/")) return serveSkill(request, env, url);
    const target = rewriteGatewayPath(originalPath);

    if (!target.startsWith("/api/") && target !== "/api") {
      // Not a gateway/API path (only possible on misconfiguration) → static assets.
      return env.ASSETS.fetch(request);
    }
    url.pathname = target;

    try {
      const response = await coreStub(env).fetch(buildCoreRequest(request, url, originalPath));
      // A 5xx may be an upstream provider's answer or a broken RouterCore; the
      // watchdog probes RouterCore itself before it concludes anything.
      if (response.status >= 500) ctx.waitUntil(investigate(env, coreProbe(env)));
      return applyApiSecurityHeaders(response);
    } catch (error) {
      // Never leak internals; details go to the (private) Worker logs only.
      console.error("[edge] RouterCore request failed:", error instanceof Error ? error.message : "unknown error");
      ctx.waitUntil(investigate(env, coreProbe(env)));
      return applyApiSecurityHeaders(jsonError(503, "Service temporarily unavailable", "core_unavailable"));
    }
  },

  /** Cron safety net: make sure RouterCore's background jobs keep running. */
  async scheduled(_controller, env, ctx): Promise<void> {
    const request = new Request("https://jb-router.internal/api/__internal/cron", {
      method: "POST",
      headers: { "x-jb-internal-cron": "1" },
    });
    ctx.waitUntil(
      coreStub(env)
        .fetch(request)
        .then(async (r) => {
          await r.body?.cancel();
          if (r.status >= 500) await investigate(env, coreProbe(env));
        })
        .catch(async (error) => {
          console.error("[edge] cron dispatch failed:", error instanceof Error ? error.message : error);
          await investigate(env, coreProbe(env));
        }),
    );
  },
} satisfies ExportedHandler<Env>;
