/**
 * Token-saver integration points that depend on the host platform.
 *
 * Headroom is an external compression service reached over HTTP. On the
 * desktop edition it runs as a local process; on Cloudflare Workers you point
 * JB-Router at a Headroom instance you host elsewhere (Settings → Token Saver →
 * Headroom URL). There is no default URL because a Worker has no localhost.
 */
export const DEFAULT_HEADROOM_URL = "";

/** Only http(s) URLs to a public host are accepted (SSRF guard runs at save time). */
export function isUsableHeadroomUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    // A Worker has no localhost, so a loopback address can never be a Headroom server.
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "0.0.0.0" || host === "[::1]" || host.startsWith("127.")) return false;
    return true;
  } catch {
    return false;
  }
}
