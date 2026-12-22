/**
 * Updater configuration, read from the Worker's secrets and variables.
 *
 * The updater never changes the running code itself. It asks Cloudflare, through
 * the public Workers API and with a token the owner provided as a secret, to
 * publish a new version of this Worker — the same calls `wrangler deploy` makes.
 */
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { getEnv, getRuntime, hasRuntime } from "@/lib/platform/runtime.js";
import { getUpdateRepo } from "@/lib/platform/appInfo.js";

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const GITHUB_WEB = "https://github.com";
const GITHUB_API = "https://api.github.com";

/** Test endpoints are honoured only in the explicit dev/test mode. */
function devOverride(name, fallback) {
  if (String(getEnv("ALLOW_PRIVATE_UPSTREAMS") ?? "").toLowerCase() !== "true") return fallback;
  return String(getEnv(name) ?? "").trim().replace(/\/+$/, "") || fallback;
}

export function getTrustedKeys() {
  const keys = Array.isArray(APP_INFO.releaseKeys) ? APP_INFO.releaseKeys : [];
  return keys.filter((k) => k && typeof k.id === "string" && typeof k.publicKey === "string");
}

export function getUpdaterConfig() {
  const repo = getUpdateRepo();
  const accountId = String(getEnv("CLOUDFLARE_ACCOUNT_ID") ?? "").trim();
  const token = String(getEnv("CLOUDFLARE_DEPLOY_TOKEN") ?? "").trim();
  const scriptName = String(getEnv("CLOUDFLARE_SCRIPT_NAME") ?? "").trim() || APP_INFO.workerName || "jb-router";
  return {
    repo,
    accountId,
    token,
    scriptName,
    githubToken: String(getEnv("GITHUB_TOKEN") ?? "").trim() || null,
    trustedKeys: getTrustedKeys(),
    cloudflareApi: devOverride("UPDATER_CLOUDFLARE_API", CLOUDFLARE_API),
    githubWeb: devOverride("UPDATER_GITHUB_WEB", GITHUB_WEB),
    githubApi: devOverride("UPDATER_GITHUB_API", GITHUB_API),
    userAgent: `${APP_INFO.name}/${APP_INFO.version}`,
  };
}

/** What is missing before one-click updates can work (never reveals values). */
export function getUpdaterReadiness(config = getUpdaterConfig()) {
  const problems = [];
  if (!config.repo) problems.push({ code: "update_check_off", message: "The update check is turned off (UPDATE_CHECK_REPO=off)." });
  if (!config.trustedKeys.length) problems.push({ code: "no_release_key", message: "This build has no release signing key pinned." });
  if (!config.accountId) problems.push({ code: "no_account_id", message: "The CLOUDFLARE_ACCOUNT_ID variable is not set." });
  else if (!/^[0-9a-f]{32}$/.test(config.accountId)) problems.push({ code: "bad_account_id", message: "CLOUDFLARE_ACCOUNT_ID is not a 32-character account id." });
  if (!config.token) problems.push({ code: "no_deploy_token", message: "The CLOUDFLARE_DEPLOY_TOKEN secret is not set." });
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(config.scriptName)) problems.push({ code: "bad_script_name", message: "CLOUDFLARE_SCRIPT_NAME is not a valid Worker name." });
  const canCheck = Boolean(config.repo && config.trustedKeys.length);
  const canDeploy = problems.length === 0;
  return { canCheck, canDeploy, problems, scriptName: config.scriptName, repo: config.repo };
}

/** Cloudflare version id of the code that is running right now (version metadata binding). */
export function getRunningCfVersionId() {
  if (!hasRuntime()) return null;
  const meta = getRuntime().env?.CF_VERSION;
  const id = meta && typeof meta === "object" ? meta.id : null;
  return typeof id === "string" && /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

export function getRunningBuild() {
  return {
    version: APP_INFO.version,
    commit: APP_INFO.commit || null,
    buildTime: APP_INFO.buildTime || null,
    cfVersionId: getRunningCfVersionId(),
  };
}
