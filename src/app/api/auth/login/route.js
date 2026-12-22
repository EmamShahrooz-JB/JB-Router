import { NextResponse } from "next/server";
import { getSettings } from "@/lib/localDb";
import { cookies } from "next/headers";
import { setDashboardAuthCookie, verifyDashboardPassword, getPasswordState } from "@/lib/auth/dashboardSession";
import { isOidcConfigured } from "@/lib/auth/oidc";
import { isSamlConfigured } from "@/lib/auth/saml.js";
import { checkLock, recordFail, recordSuccess, getClientIp } from "@/lib/auth/loginLimiter";

const RESET_HINT = "Forgot password? See docs/SECRETS.md → \"Resetting the dashboard password\".";
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(request) {
  try {
    const ip = getClientIp(request);
    const lock = checkLock(ip);
    if (lock.locked) {
      return NextResponse.json(
        { error: `Too many failed attempts. Try again in ${lock.retryAfter}s. ${RESET_HINT}`, retryAfter: lock.retryAfter, resetHint: RESET_HINT },
        { status: 429, headers: { "Retry-After": String(lock.retryAfter) } }
      );
    }

    const { password } = await request.json();
    const settings = await getSettings();


    if (settings.authMode === "sso" || settings.authMode === "saml" || settings.authMode === "oidc") {
      const ssoType = settings.ssoType || (settings.authMode === "saml" ? "saml" : "oidc");
      if (ssoType === "saml" && isSamlConfigured(settings)) {
        return NextResponse.json({ error: "Password login is disabled. Use SAML SSO sign in." }, { status: 403 });
      }
      if (ssoType === "oidc" && isOidcConfigured(settings)) {
        return NextResponse.json({ error: "Password login is disabled. Use OIDC sign in." }, { status: 403 });
      }
    }

    // Fail closed: there is no built-in default password. Until the operator
    // provides INITIAL_PASSWORD (Cloudflare secret) nobody can sign in.
    if ((await getPasswordState()) === "unset") {
      return NextResponse.json(
        {
          error: "Dashboard password is not configured. Set the INITIAL_PASSWORD secret (wrangler secret put INITIAL_PASSWORD) and try again.",
          setupRequired: true,
        },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    if (typeof password !== "string" || password.length === 0 || password.length > 1024) {
      return NextResponse.json({ error: "Invalid password." }, { status: 400, headers: NO_STORE_HEADERS });
    }

    if (await verifyDashboardPassword(password)) {
      recordSuccess(ip);
      const cookieStore = await cookies();
      await setDashboardAuthCookie(cookieStore, request);
      return NextResponse.json({ success: true, mustChangePassword: false }, { headers: NO_STORE_HEADERS });
    }

    const { remainingBeforeLock } = recordFail(ip);
    const postLock = checkLock(ip);
    if (postLock.locked) {
      return NextResponse.json(
        { error: `Too many failed attempts. Try again in ${postLock.retryAfter}s. ${RESET_HINT}`, retryAfter: postLock.retryAfter, resetHint: RESET_HINT },
        { status: 429, headers: { "Retry-After": String(postLock.retryAfter) } }
      );
    }
    return NextResponse.json(
      { error: `Invalid password. ${remainingBeforeLock} attempt(s) left before lockout.`, remainingBeforeLock },
      { status: 401 }
    );
  } catch (error) {
    console.warn("[auth] login failed:", error?.message);
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}
