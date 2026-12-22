/**
 * Which providers can run on this deployment platform (Cloudflare Workers).
 *
 * A Worker has no local browser, no child processes, no native addons and no
 * file system. Providers whose transport depends on one of those cannot work
 * and are listed here with the reason. The dashboard shows them as unavailable
 * and the API refuses to create connections for them, so nothing is offered
 * that would only fail at request time.
 */
export const PLATFORM = "cloudflare-workers";

const BROWSER = "Needs a local headless browser (Playwright), which cannot run on Cloudflare Workers.";
const TLS = "Needs browser TLS-fingerprint impersonation (native wreq-js addon), which cannot run on Cloudflare Workers.";
const CLI = "Drives a locally installed CLI as a child process, which cannot run on Cloudflare Workers.";
const DEVICE = "Uses the host machine's own audio stack, which does not exist on Cloudflare Workers.";

export const UNSUPPORTED_PROVIDERS = Object.freeze({
  "chatgpt-web": BROWSER,
  "gemini-web": BROWSER,
  "muse-web": BROWSER,
  "grok-web": TLS,
  "devin-cli": CLI,
  "local-device": DEVICE,
});

export function isProviderSupported(providerId) {
  return !Object.prototype.hasOwnProperty.call(UNSUPPORTED_PROVIDERS, String(providerId || ""));
}

export function getProviderUnsupportedReason(providerId) {
  return UNSUPPORTED_PROVIDERS[String(providerId || "")] || null;
}

/** Features of the desktop edition that have a different shape on Workers. */
export const PLATFORM_FEATURES = Object.freeze({
  localOAuthCallback: false, // no loopback listener → manual paste / device-code flows
  credentialAutoImport: false, // cannot read IDE credential stores on a user's disk
  cliToolAutoConfig: false, // cannot write config files on a user's machine → copy-paste config
  mitmProxy: false,
  tunnel: false, // already public on workers.dev / a custom domain
  outboundSocketProxy: true, // http:// and socks5:// via cloudflare:sockets
  samlSso: false, // XML-DSig stack is Node-only; OIDC SSO is available
  oidcSso: true,
});
