/**
 * Access guard — deny-by-default authorisation for every API request.
 *
 * JB-Router is always internet-facing (it runs on Cloudflare's edge), so the
 * "requests from localhost are trusted" shortcuts of the desktop original do
 * not exist here. Rules:
 *
 *   • PUBLIC_API_PATHS          → open (health, login, version, locale…).
 *   • Gateway (/api/v1, v1beta) → valid gateway API key OR dashboard session.
 *   • Everything else in /api   → dashboard session (or login explicitly
 *                                  disabled by the operator, see below).
 *   • Session-authenticated, state-changing requests must be same-origin (CSRF).
 */
import { requestScope } from "next/headers";
import { NextResponse } from "next/server";
import { getSettings, validateApiKey } from "@/lib/localDb";
import { verifyDashboardAuthToken } from "@/lib/auth/dashboardSession";
import { getEnv } from "@/lib/platform/runtime.js";

const INTERNAL = Symbol.for("jb-router.internal-request");
const SESSION_AUTH = Symbol.for("jb-router.session-authenticated");

const PUBLIC_API_PATHS = [
  "/api/health",
  "/api/init",
  "/api/locale",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/status",
  "/api/auth/oidc",
  "/api/auth/saml",
  "/api/version",
  "/api/about",
  "/api/settings/require-login",
];

const GATEWAY_PREFIXES = ["/api/v1", "/api/v1beta"];

/** Always require a real session, even when login has been disabled. */
const ALWAYS_SESSION = ["/api/settings/database", "/api/updates"];

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function matches(pathname, list) {
  return list.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isGatewayPath(pathname) {
  return matches(pathname, GATEWAY_PREFIXES);
}

export function extractApiKey(request) {
  const authHeader = request.headers.get("authorization");
  if (authHeader && /^bearer\s+/i.test(authHeader)) return authHeader.replace(/^bearer\s+/i, "").trim();
  const apiKeyHeader = request.headers.get("x-api-key");
  if (apiKeyHeader) return apiKeyHeader.trim();
  const googleApiKeyHeader = request.headers.get("x-goog-api-key");
  if (googleApiKeyHeader) return googleApiKeyHeader.trim();
  try {
    return new URL(request.url).searchParams.get("key") || null;
  } catch {
    return null;
  }
}

function sessionToken(request) {
  return request.cookies?.get?.("auth_token")?.value || null;
}

async function hasValidSession(request) {
  return verifyDashboardAuthToken(sessionToken(request));
}

/** Operators may turn the login off only by opting in through configuration. */
export function isLoginDisableAllowed() {
  return String(getEnv("ALLOW_DISABLE_LOGIN", "")).toLowerCase() === "true";
}

/** Effective "login required" flag (settings value gated by ALLOW_DISABLE_LOGIN). */
export async function isLoginRequired() {
  if (!isLoginDisableAllowed()) return true;
  try {
    const settings = await getSettings();
    return settings?.requireLogin !== false;
  } catch {
    return true; // fail closed
  }
}

export async function isAuthenticated(request) {
  if (request?.[INTERNAL]) return true;
  if (await hasValidSession(request)) return true;
  return !(await isLoginRequired());
}

/**
 * CSRF defence for cookie-authenticated mutations: the browser-provided Origin
 * (or Sec-Fetch-Site) must show the request comes from our own pages.
 */
export function isSameOriginRequest(request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host === new URL(request.url).host;
    } catch {
      return false;
    }
  }
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  // Non-browser client (no Origin, no Fetch Metadata): cookies are not ambient
  // there, so there is no CSRF vector.
  return true;
}

/** Marks a request created by server code (in-process dispatch) as trusted. */
export function markInternalRequest(request) {
  Object.defineProperty(request, INTERNAL, { value: true, enumerable: false });
  return request;
}

export function isInternalRequest(request) {
  return Boolean(request?.[INTERNAL]);
}

/**
 * True when the gateway call was authorised by a dashboard session (no API key)
 * or originates from server code. Falls back to the ambient request scope so it
 * still works when a route handed the handler a rebuilt Request object.
 */
export function isSessionAuthenticated(request) {
  if (request?.[SESSION_AUTH] || isInternalRequest(request)) return true;
  try {
    const ambient = requestScope.getStore()?.request;
    return Boolean(ambient && ambient !== request && (ambient[SESSION_AUTH] || ambient[INTERNAL]));
  } catch {
    return false;
  }
}

function unauthorized(message = "Unauthorized") {
  return NextResponse.json({ error: message }, { status: 401 });
}

function forbidden(message) {
  return NextResponse.json({ error: message }, { status: 403 });
}

/**
 * @param {Request & { nextUrl: URL, cookies: any }} request
 * @returns {Promise<Response>} NextResponse.next() to continue, or the denial response
 */
export async function guardRequest(request) {
  const { pathname } = request.nextUrl;
  const method = request.method.toUpperCase();

  if (!pathname.startsWith("/api/")) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (pathname.startsWith("/api/__internal")) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // CORS preflights carry no credentials by design.
  if (method === "OPTIONS") return NextResponse.next();

  if (isGatewayPath(pathname)) {
    const apiKey = extractApiKey(request);
    if (apiKey && (await validateApiKey(apiKey))) return NextResponse.next();
    if (await hasValidSession(request)) {
      if (!SAFE_METHODS.has(method) && !isSameOriginRequest(request)) return forbidden("Cross-origin request blocked");
      Object.defineProperty(request, SESSION_AUTH, { value: true, enumerable: false });
      return NextResponse.next();
    }
    return NextResponse.json(
      { error: { message: "A valid API key is required", type: "authentication_error", code: "invalid_api_key" } },
      { status: 401 },
    );
  }

  if (matches(pathname, PUBLIC_API_PATHS)) return NextResponse.next();

  const session = await hasValidSession(request);
  if (matches(pathname, ALWAYS_SESSION) && !session) return unauthorized();
  if (!session && (await isLoginRequired())) return unauthorized();

  if (!SAFE_METHODS.has(method) && !isSameOriginRequest(request)) return forbidden("Cross-origin request blocked");
  if (session) Object.defineProperty(request, SESSION_AUTH, { value: true, enumerable: false });
  return NextResponse.next();
}
