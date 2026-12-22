/** Small HTTP helpers: JSON answers, cookies, and the checks every request passes. */

export const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
};

export function json(data, status = 200, headers = null) {
  const out = new Headers({ "content-type": "application/json; charset=utf-8", ...SECURITY_HEADERS });
  if (headers) for (const [key, value] of headers) out.append(key, value);
  return new Response(JSON.stringify(data), { status, headers: out });
}

export function failure(status, code, message, extra = null, headers = null) {
  return json({ error: { code, message, ...(extra || {}) } }, status, headers);
}

export function redirect(location, headers = null, status = 302) {
  const out = new Headers({ location, ...SECURITY_HEADERS });
  if (headers) for (const [key, value] of headers) out.append(key, value);
  return new Response(null, { status, headers: out });
}

/**
 * A path that is neither a file nor an endpoint. Files are served before
 * this script runs, so reaching here means the file does not exist: answer
 * 404 for anything that looks like a file and send the rest to the page.
 */
export function missingPage(url) {
  const headers = { ...SECURITY_HEADERS, "cache-control": "no-store" };
  if (url.pathname.startsWith("/assets/") || /\.[a-z0-9]{2,5}$/i.test(url.pathname)) {
    return new Response("Not found\n", { status: 404, headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
  }
  return new Response(null, { status: 302, headers: { ...headers, location: "/" } });
}

export function readCookies(request) {
  const out = {};
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const cut = part.indexOf("=");
    if (cut > 0) out[part.slice(0, cut).trim()] = part.slice(cut + 1).trim();
  }
  return out;
}

/**
 * Every cookie is HttpOnly, Secure and host-only (the __Host- prefix makes the
 * browser refuse it otherwise). Nothing sensitive is ever readable by scripts.
 * @param {"Strict"|"Lax"} sameSite Lax only where a return from Cloudflare's sign-in must carry the cookie
 */
export function cookie(name, value, { maxAge, sameSite = "Strict" }) {
  return `__Host-${name}=${value}; Path=/; HttpOnly; Secure; SameSite=${sameSite}; Max-Age=${maxAge}`;
}

export const clearCookie = (name) => `__Host-${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export const getCookie = (cookies, name) => cookies[`__Host-${name}`] || "";

export function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || "";
}

/**
 * A request that changes something must come from this site's own pages:
 * the Origin must be ours, and it must carry a header a plain form or a
 * cross-site script cannot set without a (refused) preflight.
 */
export function checkWrite(request, origin) {
  const from = request.headers.get("origin");
  if (!from || from !== origin) return "bad_origin";
  if (request.headers.get("x-jbd") !== "1") return "missing_header";
  if (!String(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return "bad_content_type";
  return null;
}

export async function readJson(request, limit = 16 * 1024) {
  const text = await request.text();
  if (text.length > limit) return null;
  try {
    const value = JSON.parse(text || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
