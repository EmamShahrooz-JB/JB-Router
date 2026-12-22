/**
 * Application identity + version information — the single place every API
 * route and UI surface reads it from. Static facts come from the generated
 * APP_INFO (package.json + jb.config.json); the "current release" is looked up
 * from the project's GitHub releases and cached in the database.
 */
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { getEnv, getRuntime, hasRuntime } from "@/lib/platform/runtime.js";
import { getAdapter } from "@/lib/db/driver.js";

const RELEASE_CACHE_KEY = "release:latest";
const RELEASE_TTL_MS = 6 * 60 * 60 * 1000;
const RELEASE_RETRY_MS = 15 * 60 * 1000;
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

async function readCache() {
  const db = await getAdapter();
  const row = db.get(`SELECT value FROM _meta WHERE key = ?`, [RELEASE_CACHE_KEY]);
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

async function writeCache(value) {
  const db = await getAdapter();
  db.run(`INSERT INTO _meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [
    RELEASE_CACHE_KEY,
    JSON.stringify(value),
  ]);
}

/** Parses the tag out of the Location header GitHub sends for /releases/latest. */
export function releaseFromLocation(repo, location) {
  const match = /\/releases\/tag\/([^/?#]+)/.exec(String(location || ""));
  if (!match) return null;
  const tag = decodeURIComponent(match[1]);
  if (!SEMVER.test(tag)) return null;
  return { version: tag.replace(/^v/, ""), url: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`, publishedAt: null };
}

async function latestReleaseFromRedirect(repo, attempts = []) {
  try {
    const response = await fetch(`https://github.com/${repo}/releases/latest`, {
      redirect: "manual",
      headers: { "user-agent": `${APP_INFO.name}/${APP_INFO.version}` },
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    const found = releaseFromLocation(repo, response.headers.get("location"));
    if (!found) attempts.push(`release page ${response.status}`);
    return found;
  } catch (error) {
    attempts.push(`release page ${error?.name === "TimeoutError" ? "timeout" : "unreachable"}`);
    return null;
  }
}

async function fetchLatestRelease(repo) {
  const headers = { accept: "application/vnd.github+json", "user-agent": `${APP_INFO.name}/${APP_INFO.version}` };
  const signal = AbortSignal.timeout(5000);
  const attempts = [];
  // Prefer a published release; fall back to the newest tag for repos that only tag.
  const release = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers, signal });
  if (release.ok) {
    const data = await release.json();
    if (SEMVER.test(data?.tag_name || "")) {
      return { version: String(data.tag_name).replace(/^v/, ""), url: data.html_url || null, publishedAt: data.published_at || null };
    }
  } else {
    attempts.push(`api ${release.status}`);
    await release.body?.cancel();
  }
  // GitHub's REST API limits anonymous calls per IP address, and Cloudflare's
  // outbound addresses are shared, so the call above is often refused in
  // production. The public release page is not rate-limited that way: it
  // redirects to /releases/tag/<tag>, which is all that is needed here.
  const viaRedirect = await latestReleaseFromRedirect(repo, attempts);
  if (viaRedirect) return viaRedirect;
  const tags = await fetch(`https://api.github.com/repos/${repo}/tags?per_page=20`, { headers, signal: AbortSignal.timeout(5000) });
  if (!tags.ok) {
    await tags.body?.cancel();
    attempts.push(`tags ${tags.status}`);
    throw new Error(`GitHub refused the request (${attempts.join(", ")})`);
  }
  const list = await tags.json();
  const versions = (Array.isArray(list) ? list : [])
    .map((tag) => String(tag?.name || ""))
    .filter((name) => SEMVER.test(name))
    .sort((a, b) => compareVersions(b, a));
  if (!versions.length) return { version: null, url: null, publishedAt: null };
  return { version: versions[0].replace(/^v/, ""), url: `https://github.com/${repo}/releases/tag/${versions[0]}`, publishedAt: null };
}

/**
 * Version status shown in the header badge, the JB-Router section and About.
 * Never throws: an unreachable GitHub simply yields `latestVersion: null`.
 */
export async function getVersionStatus({ force = false } = {}) {
  const installed = APP_INFO.version;
  const repo = getUpdateRepo();
  const base = { installedVersion: installed, currentVersion: installed, latestVersion: null, hasUpdate: false, releaseUrl: null, checkedAt: null, updateCheck: repo ? "enabled" : "disabled", error: null };
  if (!repo) return base;

  let cache = null;
  try {
    cache = await readCache();
  } catch {}
  const now = Date.now();
  const fresh = cache && cache.repo === repo && now - cache.checkedAt < (cache.error ? RELEASE_RETRY_MS : RELEASE_TTL_MS);
  if (!fresh || force) {
    try {
      const latest = await fetchLatestRelease(repo);
      cache = { repo, checkedAt: now, version: latest.version, url: latest.url, publishedAt: latest.publishedAt, error: null };
    } catch (error) {
      cache = { repo, checkedAt: now, version: cache?.version ?? null, url: cache?.url ?? null, publishedAt: cache?.publishedAt ?? null, error: `Update check failed: ${String(error?.message || "network error").slice(0, 160)}` };
      console.warn("[version] update check failed:", error?.message || "unknown error");
    }
    try {
      await writeCache(cache);
    } catch {}
  }
  const latestVersion = cache?.version || null;
  return {
    ...base,
    latestVersion,
    hasUpdate: latestVersion ? compareVersions(latestVersion, installed) > 0 : false,
    releaseUrl: cache?.url || null,
    publishedAt: cache?.publishedAt || null,
    checkedAt: cache?.checkedAt ? new Date(cache.checkedAt).toISOString() : null,
    error: cache?.error || null,
  };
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
