/**
 * Platform runtime bridge.
 *
 * The Durable Object (worker/core.ts) installs a single runtime object when it
 * boots. Application code reaches platform services (SQLite storage, bindings,
 * waitUntil) only through this module — it never imports `cloudflare:*`
 * directly, which keeps the application layer portable and unit-testable.
 *
 * @typedef {object} PlatformRuntime
 * @property {object} storage      Durable Object storage (ctx.storage)
 * @property {Record<string, any>} env  Worker bindings (vars + secrets)
 * @property {(p: Promise<any>) => void} waitUntil  Extends the DO lifetime
 * @property {string} [colo]       Cloudflare data-center code (last seen)
 * @property {string} [origin]     Public origin of this deployment (last seen)
 * @property {(bookmark: string) => Promise<any>} [restoreToBookmark]  Schedules a point-in-time restore of the storage
 */

const KEY = "__JB_ROUTER_RUNTIME__";

/** @param {PlatformRuntime} runtime */
export function installRuntime(runtime) {
  globalThis[KEY] = runtime;
}

/** @returns {PlatformRuntime} */
export function getRuntime() {
  const runtime = globalThis[KEY];
  if (!runtime) throw new Error("[platform] runtime is not installed");
  return runtime;
}

export function hasRuntime() {
  return Boolean(globalThis[KEY]);
}

/** Read an environment variable / secret. Never log the returned value. */
export function getEnv(name, fallback = undefined) {
  const runtime = globalThis[KEY];
  const value = runtime?.env?.[name];
  if (typeof value === "string" && value !== "") return value;
  const fromProcess = globalThis.process?.env?.[name];
  if (typeof fromProcess === "string" && fromProcess !== "") return fromProcess;
  return fallback;
}

/** Keep background work alive after the response has been returned. */
export function waitUntil(promise) {
  try {
    globalThis[KEY]?.waitUntil?.(Promise.resolve(promise).catch(() => {}));
  } catch {
    /* best effort */
  }
}

/** Public origin (scheme + host) of this deployment, e.g. https://jb-router.example.workers.dev */
export function getPublicOrigin() {
  return getEnv("BASE_URL") || globalThis[KEY]?.origin || "";
}

export function setRequestMeta({ origin, colo } = {}) {
  const runtime = globalThis[KEY];
  if (!runtime) return;
  if (origin) runtime.origin = origin;
  if (colo) runtime.colo = colo;
}
