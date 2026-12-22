/**
 * Application pipeline executed inside RouterCore:
 *   request → access guard → route match → handler → response post-processing.
 */
import { routes } from "./routes.gen";
import { Router, makeParams, type RouteModule } from "./router";
import { decorateRequest, isPassThrough } from "./shims/next-server";
import { requestScope, type RequestScope } from "./shims/next-headers";
import { guardRequest, markInternalRequest } from "../src/lib/auth/accessGuard.js";
import { bootPlatformServices } from "../src/lib/platform/boot.js";
import { setRequestMeta, getRuntime } from "../src/lib/platform/runtime.js";
import { HEADER_COLO } from "./env";
import { jsonError } from "./http";

const router = new Router(routes);

type Method = keyof RouteModule;
const METHODS = new Set<string>(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]);

export async function bootApplication(): Promise<void> {
  await bootPlatformServices();
  // In-process dispatch for server → self calls (never leaves the isolate).
  (getRuntime() as { internalFetch?: unknown }).internalFetch = internalFetch;
  // Remember which Cloudflare version this build is, and resume an update or
  // rollback that was waiting for this code to take over.
  try {
    const { onBoot } = await import("../src/lib/updater/engine.js");
    await onBoot();
  } catch (error) {
    console.warn("[boot] updater state not restored:", error instanceof Error ? error.message : "unknown");
  }
}

function withQueuedCookies(response: Response, scope: RequestScope): Response {
  if (scope.setCookies.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const cookie of scope.setCookies) headers.append("Set-Cookie", cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function dispatch(request: Request, pathname: string): Promise<Response> {
  const match = router.match(pathname);
  if (!match) return jsonError(404, "Not found", "not_found");

  const module = await match.entry.load();
  const method = request.method.toUpperCase();
  if (!METHODS.has(method)) return jsonError(405, "Method not allowed", "method_not_allowed");

  let handler = module[method as Method];
  if (!handler && method === "HEAD") handler = module.GET;
  if (!handler) {
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { Allow: Object.keys(module).filter((k) => METHODS.has(k)).join(", ") } });
    }
    return jsonError(405, "Method not allowed", "method_not_allowed");
  }

  const response = await handler(request, { params: makeParams(match.params) });
  if (!(response instanceof Response)) {
    console.error(`[app] ${method} ${match.entry.pattern} returned a non-Response value`);
    return jsonError(500, "Internal server error", "internal_error");
  }
  return method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
}

export async function handleAppRequest(rawRequest: Request): Promise<Response> {
  const request = decorateRequest(rawRequest);
  const url = request.nextUrl;
  // Internal probes (watchdog, cron) use a placeholder host: not a public origin.
  if (url.hostname !== "jb-router.internal") setRequestMeta({ origin: url.origin, colo: request.headers.get(HEADER_COLO) ?? undefined });

  const scope: RequestScope = { request, setCookies: [] };
  return requestScope.run(scope, async () => {
    try {
      const verdict = await guardRequest(request);
      if (!isPassThrough(verdict)) return withQueuedCookies(verdict, scope);
      return withQueuedCookies(await dispatch(request, url.pathname), scope);
    } catch (error) {
      console.error(
        `[app] ${request.method} ${url.pathname} failed:`,
        error instanceof Error ? (error.stack ?? error.message) : "unknown error",
      );
      return jsonError(500, "Internal server error", "internal_error");
    }
  });
}

/**
 * Server-initiated request to one of our own routes (e.g. the model tester
 * calling the gateway). Dispatched in-process and trusted: it skips the access
 * guard because it can only be created by server code, never by a client.
 */
export async function internalFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const origin = (getRuntime() as { origin?: string }).origin || "https://jb-router.internal";
  const url = new URL(path, origin);
  const request = decorateRequest(new Request(url.toString(), init));
  markInternalRequest(request);
  const scope: RequestScope = { request, setCookies: [] };
  return requestScope.run(scope, () => dispatch(request, url.pathname));
}
