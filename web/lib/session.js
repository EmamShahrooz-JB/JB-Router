/**
 * Client-side session helpers.
 *
 * The server is the only authority (httpOnly cookie + access guard); this
 * module just mirrors what it says so the UI can route the user correctly.
 */
let statusPromise = null;
let systemPromise = null;

export function fetchAuthStatus({ force = false } = {}) {
  if (!statusPromise || force) {
    statusPromise = fetch("/api/auth/status", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`status ${res.status}`))))
      .catch((error) => {
        statusPromise = null;
        throw error;
      });
  }
  return statusPromise;
}

export function resetAuthStatus() {
  statusPromise = null;
  systemPromise = null;
}

/** /api/system (authenticated): version, runtime, jobs, deployment id. */
export function fetchSystemInfo({ force = false, refresh = false } = {}) {
  if (!systemPromise || force || refresh) {
    systemPromise = fetch(`/api/system${refresh ? "?refresh=1" : ""}`, { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`system ${res.status}`))))
      .catch((error) => {
        systemPromise = null;
        throw error;
      });
  }
  return systemPromise;
}

const AUTH_FREE_PATHS = ["/api/auth/", "/api/health", "/api/about", "/api/version", "/api/locale", "/api/init"];

/**
 * When the session expires, any dashboard API call answers 401. Send the user
 * to the login page once instead of leaving every card in an error state.
 */
export function installSessionExpiryHandler() {
  if (window.__jbFetchPatched) return;
  window.__jbFetchPatched = true;
  const nativeFetch = window.fetch.bind(window);
  let redirecting = false;
  window.fetch = async (input, init) => {
    const response = await nativeFetch(input, init);
    if (response.status === 401 && !redirecting) {
      try {
        const url = new URL(typeof input === "string" ? input : input?.url || String(input), window.location.href);
        const sameOrigin = url.origin === window.location.origin;
        const isDashboardApi = url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/v1") && !AUTH_FREE_PATHS.some((p) => url.pathname.startsWith(p));
        // Re-auth prompts (e.g. database export) answer 401 for a wrong password — not an expired session.
        const isReauth = url.pathname.startsWith("/api/settings/database");
        if (sameOrigin && isDashboardApi && !isReauth && window.location.pathname.startsWith("/dashboard")) {
          redirecting = true;
          resetAuthStatus();
          const next = encodeURIComponent(window.location.pathname + window.location.search);
          window.location.assign(`/login?next=${next}`);
        }
      } catch {}
    }
    return response;
  };
}
