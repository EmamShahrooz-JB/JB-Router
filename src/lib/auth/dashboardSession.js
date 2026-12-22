import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { getSettings } from "@/lib/localDb";
import { getEnv } from "@/lib/platform/runtime.js";
import { getSecret, timingSafeEqualString } from "@/lib/platform/secrets.js";

const SESSION_MAX_AGE_SEC = 24 * 60 * 60;
const ISSUER = "jb-router";
const AUDIENCE = "jb-router-dashboard";

let cachedKey = null;
function signingKey() {
  if (!cachedKey) cachedKey = new TextEncoder().encode(getSecret("JWT_SECRET"));
  return cachedKey;
}

/** Workers are HTTPS-only in production; plain HTTP only happens in `wrangler dev`. */
export function shouldUseSecureCookie(request) {
  if (getEnv("AUTH_COOKIE_SECURE") === "true") return true;
  if (getEnv("AUTH_COOKIE_SECURE") === "false") return false;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

export async function createDashboardAuthToken(claims = {}) {
  return new SignJWT({ authenticated: true, ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(signingKey());
}

async function verify(token) {
  const { payload } = await jwtVerify(token, signingKey(), {
    algorithms: ["HS256"],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  if (payload.authenticated !== true) throw new Error("not an authenticated session");
  return payload;
}

export async function verifyDashboardAuthToken(token) {
  if (!token) return false;
  try {
    await verify(token);
    return true;
  } catch {
    return false;
  }
}

export async function getDashboardAuthSession(token) {
  if (!token) return null;
  try {
    return await verify(token);
  } catch {
    return null;
  }
}

export async function setDashboardAuthCookie(cookieStore, request, claims = {}) {
  const token = await createDashboardAuthToken(claims);
  cookieStore.set("auth_token", token, {
    httpOnly: true,
    secure: shouldUseSecureCookie(request),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearDashboardAuthCookie(cookieStore) {
  cookieStore.delete("auth_token");
}

/**
 * Password state of this deployment.
 *  - "custom":  a password was set in the dashboard (bcrypt hash in the DB)
 *  - "initial": the INITIAL_PASSWORD secret is in effect
 *  - "unset":   no password configured → login is impossible (fail closed)
 */
export async function getPasswordState() {
  const settings = await getSettings();
  if (settings?.password) return "custom";
  return getEnv("INITIAL_PASSWORD") ? "initial" : "unset";
}

/**
 * Verify the dashboard password (login + re-auth for sensitive actions).
 * There is NO built-in default password: without a stored hash and without
 * the INITIAL_PASSWORD secret every attempt fails.
 */
export async function verifyDashboardPassword(password) {
  if (typeof password !== "string" || !password) return false;
  const settings = await getSettings();
  const storedHash = settings?.password;
  if (storedHash) return bcrypt.compare(password, storedHash);
  const initialPassword = getEnv("INITIAL_PASSWORD");
  if (!initialPassword) return false;
  return timingSafeEqualString(password, initialPassword);
}
