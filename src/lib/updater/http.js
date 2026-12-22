/** Shared request handling for the /api/updates routes. */
import { getAdapter } from "@/lib/db/driver.js";
import { verifyDashboardPassword } from "@/lib/auth/dashboardSession";
import { checkLock, getClientIp, recordFail, recordSuccess } from "@/lib/auth/loginLimiter";
import { actorFromRequest, audit } from "./audit.js";
import { CloudflareApiError } from "./cloudflare.js";
import { GitHubError } from "./github.js";
import { ReleaseVerificationError } from "./manifest.js";
import { UpdaterError } from "./engine.js";

const NO_STORE = { "Cache-Control": "no-store" };

export function json(body, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export function errorResponse(error) {
  if (error instanceof UpdaterError) return json({ error: error.message, code: error.code }, error.status);
  if (error instanceof ReleaseVerificationError) return json({ error: error.message, code: error.code }, 422);
  if (error instanceof CloudflareApiError) return json({ error: error.message, code: "cloudflare_api" }, 502);
  if (error instanceof GitHubError) return json({ error: error.message, code: error.code }, 502);
  console.error("[updates] request failed:", error?.message || "unknown error");
  return json({ error: "The request could not be completed", code: "internal_error" }, 500);
}

export async function readJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  } catch {
    return {};
  }
}

/**
 * Updates and rollbacks change what code runs for everyone, so a session
 * cookie alone is not enough: the owner types the dashboard password again.
 * Wrong attempts share the login lockout, and every attempt is audited.
 *
 * 403 (not 401) is used for a wrong password so the dashboard does not treat
 * it as an expired session.
 *
 * @returns {Promise<{ ok: true, actor: object } | { ok: false, response: Response }>}
 */
export async function confirmOwner(request, password, action, target = null) {
  const actor = actorFromRequest(request);
  const ip = getClientIp(request);
  await getAdapter(); // the lockout counters are read synchronously from the database
  const lock = checkLock(ip);
  if (lock.locked) {
    await audit({ ...actor, action: `${action}.denied`, target, outcome: "denied", data: { reason: "locked out" } });
    return { ok: false, response: Response.json({ error: `Too many wrong passwords. Try again in ${lock.retryAfter} s.`, code: "locked", retryAfter: lock.retryAfter }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(lock.retryAfter) } }) };
  }
  if (typeof password !== "string" || !password || password.length > 1024 || !(await verifyDashboardPassword(password))) {
    recordFail(ip);
    await audit({ ...actor, action: `${action}.denied`, target, outcome: "denied", data: { reason: "wrong password" } });
    return { ok: false, response: json({ error: "The password is not correct.", code: "invalid_password" }, 403) };
  }
  recordSuccess(ip);
  return { ok: true, actor };
}
