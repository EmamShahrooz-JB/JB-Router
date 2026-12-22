/**
 * Application identity + version information — the single place every API
 * route and UI surface reads it from. Static facts come from the generated
 * APP_INFO (package.json + jb.config.json); the "current release" is the newest
 * signed release found by the updater (src/lib/updater/check.js).
 */
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { getEnv, getRuntime, hasRuntime } from "@/lib/platform/runtime.js";

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

export function getAppInfo() {
  return APP_INFO;
}

export function compareVersions(a, b) {
  const pa = SEMVER.exec(String(a || ""));
  const pb = SEMVER.exec(String(b || ""));
  if (!pa || !pb) return 0;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(pa[i]) - Number(pb[i]);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** "owner/repo" used for update checks, or null when disabled. */
export function getUpdateRepo() {
  const configured = String(getEnv("UPDATE_CHECK_REPO") ?? "").trim();
  if (configured.toLowerCase() === "off" || configured.toLowerCase() === "false") return null;
  const source = configured || APP_INFO.repository || "";
  const match = /(?:github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(source);
  return match ? match[1] : null;
}

/**
 * Version status shown in the sidebar badge, the JB-Router section and About.
 *
 * "Latest" means the newest release whose signed manifest this build could
 * verify (see src/lib/updater). A release without a valid signature is never
 * offered. Never throws: an unreachable GitHub simply yields `latestVersion: null`.
 */
export async function getVersionStatus({ force = false } = {}) {
  const installed = APP_INFO.version;
  const repo = getUpdateRepo();
  const base = { installedVersion: installed, currentVersion: installed, latestVersion: null, hasUpdate: false, releaseUrl: null, publishedAt: null, checkedAt: null, updateCheck: repo ? "enabled" : "disabled", error: null };
  if (!repo) return base;
  try {
    // Imported lazily: the updater depends on this module for the repository name.
    const { getUpdateStatus } = await import("@/lib/updater/check.js");
    const status = await getUpdateStatus({ force });
    return {
      ...base,
      latestVersion: status.release?.version || null,
      hasUpdate: Boolean(status.available),
      releaseUrl: status.release?.releaseUrl || null,
      publishedAt: status.release?.builtAt || null,
      checkedAt: status.checkedAt,
      error: status.error || (status.releaseState === "rejected" ? "A release was found but failed verification" : null),
    };
  } catch (error) {
    console.warn("[version] update check failed:", error?.message || "unknown error");
    return { ...base, error: "Update check failed" };
  }
}

/** Public, non-sensitive identity (safe for the login page). */
export function getPublicAbout() {
  const { name, shortName, tagline, description, creator, developer, license, repository, platform, upstream, status } = APP_INFO;
  return { name, shortName, tagline, description, creator, developer, license, repository, platform, status, upstream };
}

/** Technical / runtime facts for the About page (authenticated). */
export function getRuntimeInfo() {
  const runtime = hasRuntime() ? getRuntime() : {};
  return {
    platform: APP_INFO.platform,
    runtime: "workerd (V8 isolate)",
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent || null : null,
    storage: "Durable Object SQLite",
    scheduler: "Durable Object alarms + Cron Trigger",
    colo: runtime.colo || null,
    origin: runtime.origin || null,
    compatibilityFlags: ["nodejs_compat"],
    buildTime: APP_INFO.buildTime || null,
    commit: APP_INFO.commit || null,
  };
}
