import { useEffect, useState, useRef } from "react";
import Button from "@/shared/components/Button";
import Input from "@/shared/components/Input";
import BrandMark from "@/shared/components/BrandMark";
import ThemeToggle from "@/shared/components/ThemeToggle";
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { BrandLoader } from "../components/Loaders.jsx";
import { resetAuthStatus } from "../lib/session.js";

/** Only same-origin dashboard paths are accepted as a post-login target. */
function safeNext() {
  const raw = new URLSearchParams(window.location.search).get("next") || "";
  return /^\/dashboard(\/|\?|$)/.test(raw) && !raw.includes("//") ? raw : "/dashboard";
}

function enterDashboard() {
  resetAuthStatus();
  // Full navigation: every store starts clean with the new session.
  window.location.assign(safeNext());
}

export default function LoginPage() {
  const [status, setStatus] = useState(null); // null = loading
  const [statusError, setStatusError] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [showReset, setShowReset] = useState(false);
  const [retryAfter, setRetryAfter] = useState(0);
  const [loading, setLoading] = useState(false);
  const [mustChange, setMustChange] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const cardRef = useRef(null);

  // A refused sign-in shakes the card once, like a head saying no.
  useEffect(() => {
    const card = cardRef.current;
    if (!error || !card) return;
    card.classList.remove("jb-shake");
    void card.offsetWidth; // restart the animation when the same error comes back
    card.classList.add("jb-shake");
  }, [error, loading]);

  useEffect(() => {
    if (retryAfter <= 0) return undefined;
    const id = setInterval(() => setRetryAfter((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(id);
  }, [retryAfter]);

  const loadStatus = () => {
    setStatusError("");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    fetch("/api/auth/status", { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.authenticated === true || data.requireLogin === false) {
          enterDashboard();
          return;
        }
        setStatus(data);
      })
      .catch(() => setStatusError("Could not reach the JB-Router API. Check your connection and try again."))
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  };

  useEffect(loadStatus, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.mustChangePassword) setMustChange(true);
        else enterDashboard();
        return;
      }
      if (data.setupRequired) {
        setStatus((prev) => ({ ...(prev || {}), setupRequired: true }));
        return;
      }
      setError(data.error || "Invalid password");
      if (data.resetHint) setShowReset(true);
      if (data.retryAfter) setRetryAfter(Number(data.retryAfter));
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleSetNewPassword = async (e) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: password, newPassword }),
      });
      if (res.ok) enterDashboard();
      else setError((await res.json().catch(() => ({}))).error || "Failed to set password");
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  if (!status) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg lg-stage lg-app-shell p-4">
        <BrandLoader label={statusError || "Loading…"} idle={!!statusError} />
        {statusError && (
          <Button variant="primary" onClick={loadStatus}>Retry</Button>
        )}
      </div>
    );
  }

  const ssoMode = ["sso", "oidc", "both"].includes(status.authMode);
  const oidcAvailable = ssoMode && (status.ssoType || "oidc") === "oidc" && status.oidcConfigured === true;
  const passwordAvailable = status.authMode === "password" || status.authMode === "both" || !oidcAvailable;

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-bg lg-stage lg-app-shell p-4">
      <div className="absolute right-4 top-4 z-20">
        <ThemeToggle variant="card" />
      </div>

      <div className="relative z-10 w-full max-w-md jb-page-enter jb-stagger">
        <div className="mb-7 flex flex-col items-center text-center">
          <h1 className="text-text-main">
            <BrandMark variant="wordmark" size={38} title={APP_INFO.name} className="max-w-full" />
          </h1>
          <p className="mt-3 text-sm text-text-muted">
            {status.setupRequired
              ? "One step left before you can sign in"
              : oidcAvailable && !passwordAvailable
                ? "Sign in with your identity provider"
                : "Sign in to your dashboard"}
          </p>
        </div>

        <div ref={cardRef} className="rounded-[22px] lg-surface p-6">
          {status.setupRequired ? (
            <div className="flex flex-col gap-3 text-sm">
              <div className="flex items-start gap-2 rounded-[12px] border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-amber-700 dark:text-amber-300">
                <span aria-hidden="true" className="material-symbols-outlined mt-px text-[18px]">key</span>
                <p>No dashboard password is configured yet. JB-Router has no default password, so sign-in stays closed until you set one.</p>
              </div>
              <p className="text-text-muted">Run this once from the project folder, then reload this page:</p>
              <pre className="overflow-x-auto rounded-[10px] px-3 py-2 font-mono text-xs text-text-main lg-inset">npx wrangler secret put INITIAL_PASSWORD</pre>
              <p className="text-xs text-text-muted">
                Or add the secret in the Cloudflare dashboard under Workers &amp; Pages → your Worker → Settings → Variables and Secrets.
              </p>
              <Button variant="primary" className="w-full" onClick={() => { setStatus(null); loadStatus(); }}>
                I have set it — reload
              </Button>
            </div>
          ) : mustChange ? (
            <form onSubmit={handleSetNewPassword} className="flex flex-col gap-4">
              <p className="text-center text-sm text-amber-700 dark:text-amber-400">Choose a new password to continue.</p>
              <Input label="New password" type="password" autoComplete="new-password" placeholder="Enter new password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required autoFocus error={error} />
              <Button type="submit" variant="primary" className="w-full" loading={loading} disabled={!newPassword}>Set password</Button>
            </form>
          ) : (
            <div className="flex flex-col gap-4">
              {oidcAvailable && (
                <Button type="button" variant={passwordAvailable ? "secondary" : "primary"} className="w-full" onClick={() => { window.location.href = "/api/auth/oidc/start"; }}>
                  {status.oidcLoginLabel || "Sign in with OIDC"}
                </Button>
              )}

              {oidcAvailable && passwordAvailable && (
                <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider text-text-muted">
                  <span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" />
                </div>
              )}

              {passwordAvailable && (
                <form onSubmit={handleLogin} className="flex flex-col gap-4">
                  {ssoMode && !oidcAvailable && (
                    <p className="text-center text-xs text-amber-700 dark:text-amber-400">
                      Single sign-on is enabled but not fully configured. Password sign-in stays available for recovery.
                    </p>
                  )}
                  <div className="flex flex-col gap-2">
                    <Input label="Password" type="password" autoComplete="current-password" placeholder="Enter password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus={!oidcAvailable} error={error} />
                    {retryAfter > 0 && (
                      <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                        Too many attempts. Try again in <span className="font-mono">{retryAfter}s</span>.
                      </p>
                    )}
                  </div>
                  <Button type="submit" variant="primary" className="w-full" loading={loading} disabled={retryAfter > 0 || !password}>
                    {retryAfter > 0 ? `Wait ${retryAfter}s` : "Sign in"}
                  </Button>
                  <button type="button" onClick={() => setShowReset((v) => !v)} aria-expanded={showReset} className="jb-focus mx-auto rounded-full text-xs text-text-muted hover:text-text-main">
                    Forgot your password?
                  </button>
                  <div data-open={showReset} className="jb-collapse -mt-2" inert={!showReset}>
                    <div className="rounded-[12px] px-3 py-2.5 text-xs leading-relaxed text-text-muted lg-inset">
                      Passwords cannot be recovered, only reset by the person who deployed this Worker: set a new{" "}
                      <code className="font-mono text-text-main">INITIAL_PASSWORD</code> secret, change the{" "}
                      <code className="font-mono text-text-main">PASSWORD_RESET_NONCE</code> variable to any new value, and redeploy. Details are in{" "}
                      <code className="font-mono text-text-main">docs/SECRETS.md</code>.
                    </div>
                  </div>
                </form>
              )}

              {!passwordAvailable && error && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{error}</p>}
            </div>
          )}
        </div>

        <p className="mt-5 text-center text-xs text-text-muted">
          {APP_INFO.name} v{APP_INFO.version} · {APP_INFO.platform}
        </p>
      </div>
    </div>
  );
}
