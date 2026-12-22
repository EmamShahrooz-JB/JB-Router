// Loopback callback servers cannot exist on Cloudflare Workers. The dashboard
// uses the manual "paste callback URL" flow instead (see ./oauthSessions.js).
export function startLocalServer() {
  return Promise.reject(new Error("Local OAuth callback servers are not available on Cloudflare Workers"));
}
export function waitForCallback() {
  return Promise.reject(new Error("Local OAuth callback servers are not available on Cloudflare Workers"));
}
