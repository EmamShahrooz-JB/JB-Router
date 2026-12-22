/**
 * Update detection: is there a newer, verifiable JB-Router release, and has the
 * default branch moved ahead of the installed build?
 *
 * Detection never installs anything. Installing needs the owner's explicit
 * confirmation (see engine.js → startUpdate).
 */
import { getRunningBuild, getUpdaterConfig, getUpdaterReadiness } from "./config.js";
import { fetchBranchStatus, fetchVerifiedManifest, GitHubError } from "./github.js";
import { ReleaseVerificationError, summarizeManifest } from "./manifest.js";
import { compareSemver, isNewer } from "./semver.js";
import { getActiveRun, getState, setState } from "./store.js";
import { audit } from "./audit.js";

const CHECK_TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;
export const SNOOZE_MS = 24 * 60 * 60 * 1000;

async function lookUp(config, installed) {
  const out = { checkedAt: Date.now(), repo: config.repo, release: null, releaseState: "none", releaseNote: null, keyId: null, branch: null, error: null };
  try {
    const { manifest, keyId } = await fetchVerifiedManifest(config, null);
    out.release = summarizeManifest(manifest);
    out.keyId = keyId;
    out.releaseState = "verified";
  } catch (error) {
    if (error instanceof ReleaseVerificationError) {
      // Something is published but must not be trusted. Tell the owner, install nothing.
      out.releaseState = "rejected";
      out.releaseNote = `${error.message} [${error.code}]`;
    } else if (error instanceof GitHubError && error.code === "asset_missing") {
      out.releaseState = "none";
      out.releaseNote = "The newest GitHub release carries no signed JB-Router manifest.";
    } else {
      out.releaseState = "error";
      out.error = String(error?.message || "Update check failed").slice(0, 300);
    }
  }
  try {
    out.branch = await fetchBranchStatus(config, installed.commit);
  } catch {
    out.branch = null;
  }
  return out;
}

/**
 * @param {{ force?: boolean, actor?: object }} [options]
 */
export async function getUpdateStatus({ force = false } = {}) {
  const config = getUpdaterConfig();
  const readiness = getUpdaterReadiness(config);
  const installed = getRunningBuild();
  const activeRun = await getActiveRun();
  const base = {
    installed,
    readiness,
    activeRun: activeRun ? { id: activeRun.id, kind: activeRun.kind, status: activeRun.status } : null,
    checkedAt: null,
    release: null,
    releaseState: readiness.canCheck ? "unknown" : "off",
    releaseNote: null,
    available: false,
    notify: false,
    branch: null,
    dismissed: null,
    error: null,
  };
  if (!readiness.canCheck) return base;

  let cache = await getState("check", null);
  const now = Date.now();
  const ttl = cache?.releaseState === "error" ? RETRY_MS : CHECK_TTL_MS;
  const stale = !cache || cache.repo !== config.repo || cache.installedVersion !== installed.version || now - cache.checkedAt > ttl;
  if (stale || force) {
    const previous = cache;
    cache = { ...(await lookUp(config, installed)), installedVersion: installed.version };
    if (cache.releaseState === "error" && previous?.release && previous.repo === config.repo) {
      // Keep showing the last verified answer while GitHub is unreachable.
      cache.release = previous.release;
      cache.keyId = previous.keyId;
    }
    await setState("check", cache);

    const seen = await getState("announced", null);
    if (cache.releaseState === "verified" && isNewer(cache.release.version, installed.version) && seen !== cache.release.version) {
      await setState("announced", cache.release.version);
      await audit({ action: "update.detected", target: `v${cache.release.version}`, outcome: "info", data: { installed: installed.version, signedBy: cache.keyId } });
    }
    if (cache.releaseState === "rejected") {
      const mark = `rejected:${cache.releaseNote}`;
      if (seen !== mark) {
        await setState("announced", mark);
        await audit({ action: "update.rejected", target: "latest release", outcome: "denied", data: { reason: cache.releaseNote } });
      }
    }
  }

  const available = Boolean(cache.release && isNewer(cache.release.version, installed.version));
  const dismissed = await getState("dismissed", null);
  const snoozed = Boolean(available && dismissed && dismissed.version === cache.release.version && dismissed.until > now);
  return {
    ...base,
    checkedAt: new Date(cache.checkedAt).toISOString(),
    release: cache.release,
    releaseState: cache.releaseState === "verified" ? (available ? "available" : compareSemver(cache.release.version, installed.version) === 0 ? "up_to_date" : "ahead") : cache.releaseState,
    releaseNote: cache.releaseNote,
    signedBy: cache.keyId,
    available,
    notify: available && !snoozed && !activeRun,
    branch: cache.branch,
    dismissed: snoozed ? { version: dismissed.version, until: new Date(dismissed.until).toISOString() } : null,
    error: cache.error,
  };
}

/** "Not now": hide the dialog for this version for a day. The update stays available. */
export async function dismissUpdate(version, actor) {
  const until = Date.now() + SNOOZE_MS;
  await setState("dismissed", { version: String(version), until });
  await audit({ ...actor, action: "update.postponed", target: `v${version}`, outcome: "ok", data: { until: new Date(until).toISOString() } });
  return { version, until: new Date(until).toISOString() };
}

/**
 * The owner just chose an older version. Offering the newer release again the
 * moment the rollback finishes would cover its report, so the prompt is
 * postponed like "Not now"; the sidebar notice and Version Management still show it.
 */
export async function snoozeForRollback() {
  const cache = await getState("check", null);
  if (!cache?.release?.version) return null;
  const until = Date.now() + SNOOZE_MS;
  await setState("dismissed", { version: String(cache.release.version), until, reason: "rollback" });
  return { version: cache.release.version, until: new Date(until).toISOString() };
}
