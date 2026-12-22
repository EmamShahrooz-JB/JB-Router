/**
 * Cloudflare OAuth 2.0 (authorization code with a client secret and PKCE).
 * Endpoints: https://developers.cloudflare.com/fundamentals/oauth/integrate-with-cloudflare/
 *
 * Turned on by two secrets of the Deployer Worker, CF_OAUTH_CLIENT_ID and
 * CF_OAUTH_CLIENT_SECRET, taken from an OAuth client created under
 * Manage Account > OAuth clients with the redirect URL <origin>/api/oauth/callback.
 */
import { OAUTH_SCOPES } from "./permissions.js";
import { toB64Url } from "./crypto.js";

export const OAUTH_ENDPOINTS = {
  authorize: "https://dash.cloudflare.com/oauth2/auth",
  token: "https://dash.cloudflare.com/oauth2/token",
  revoke: "https://dash.cloudflare.com/oauth2/revoke",
};

export class OAuthError extends Error {
  constructor(message, code = "oauth_error") {
    super(message);
    this.name = "OAuthError";
    this.code = code;
  }
}

export function oauthConfig(env, origin) {
  const clientId = String(env.CF_OAUTH_CLIENT_ID || "").trim();
  const clientSecret = String(env.CF_OAUTH_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, redirectUri: `${origin}/api/oauth/callback` };
}

export async function pkcePair() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const verifier = toB64Url(raw);
  const challenge = toB64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

export function authorizeUrl(config, { state, challenge }) {
  const url = new URL(OAUTH_ENDPOINTS.authorize);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", [...OAUTH_SCOPES.required, ...OAUTH_SCOPES.optional].join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

async function tokenRequest(config, params, doFetch = fetch) {
  let response;
  try {
    response = await doFetch(OAUTH_ENDPOINTS.token, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", authorization: `Basic ${btoa(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`)}` },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new OAuthError("Cloudflare's sign-in service is unreachable", "oauth_unreachable");
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok || !data?.access_token) {
    // error / error_description are short, public OAuth fields; they never hold a token.
    const reason = [data?.error, data?.error_description].filter(Boolean).join(": ").slice(0, 200) || `HTTP ${response.status}`;
    throw new OAuthError(`Cloudflare did not issue access (${reason})`, data?.error === "invalid_grant" ? "oauth_expired" : "oauth_refused");
  }
  return {
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : null,
    expiresIn: Math.max(60, Number(data.expires_in) || 3600),
    expiresAt: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000,
    scope: String(data.scope || ""),
  };
}

export function exchangeCode(config, { code, verifier }, doFetch) {
  return tokenRequest(config, { grant_type: "authorization_code", code, redirect_uri: config.redirectUri, code_verifier: verifier }, doFetch);
}

export function refreshAccess(config, refreshToken, doFetch) {
  return tokenRequest(config, { grant_type: "refresh_token", refresh_token: refreshToken }, doFetch);
}

/** Best effort: tells Cloudflare to forget the grant. Returns whether Cloudflare confirmed. */
export async function revokeAccess(config, token, doFetch = fetch) {
  try {
    const response = await doFetch(OAUTH_ENDPOINTS.revoke, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${btoa(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`)}` },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}
