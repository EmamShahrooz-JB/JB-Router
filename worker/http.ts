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
