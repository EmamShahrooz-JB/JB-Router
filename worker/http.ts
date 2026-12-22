/** Small HTTP helpers shared by the edge Worker and RouterCore. */

export function jsonError(status: number, message: string, code?: string): Response {
  return Response.json({ error: code ? { message, code } : message }, { status });
}

const API_SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

/**
 * Adds baseline security headers to an API response without touching its body
 * stream. Existing values set by a handler win.
 */
export function applyApiSecurityHeaders(response: Response): Response {
  // WebSocket upgrades must be returned untouched.
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * True when the client reached Cloudflare over plain HTTP.
 *
 * Cloudflare sets `CF-Visitor` at its edge and overwrites anything the client
 * sends, so the value can be trusted in production. Local `wrangler dev` does
 * not send the header, which keeps http://localhost working.
 */
export function arrivedOverPlainHttp(request: Request): boolean {
  const visitor = request.headers.get("cf-visitor");
  if (!visitor) return false;
  try {
    return JSON.parse(visitor)?.scheme === "http";
  } catch {
    return false;
  }
}

/**
 * Answer for a plain-HTTP request to the API. Reads are sent to HTTPS. Anything
 * else is refused: a request that carries a password or an API key should fail
 * loudly, so the caller fixes the address instead of repeating the mistake.
 */
export function requireHttps(request: Request, url: URL): Response {
  const secure = new URL(url.toString());
  secure.protocol = "https:";
  if (request.method === "GET" || request.method === "HEAD") {
    return new Response(null, { status: 308, headers: { location: secure.toString(), "cache-control": "no-store" } });
  }
  return jsonError(403, `HTTPS is required. Use ${secure.origin}`, "https_required");
}
