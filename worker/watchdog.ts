/**
 * Edge watchdog — last line of defence after an update.
 *
 * The updater's own health check runs inside RouterCore. If a new version is
 * so broken that RouterCore cannot start at all, nothing in there can undo the
 * update. This module lives in the stateless edge Worker instead: when
 * RouterCore keeps failing shortly after a deployment the updater made, it asks
 * Cloudflare to route traffic back to the version that was live before.
 *
 * It acts only when ALL of these hold:
 *   • RouterCore failed three health probes in a row, spread over ~16 seconds;
 *   • the newest deployment carries the updater's marker and names the version
 *     to return to;
 *   • that deployment is between 75 seconds and 30 minutes old;
 *   • this very code belongs to that deployment.
 * It never acts on deployments made with wrangler or the Cloudflare dashboard.
 */
import type { Env } from "./env";

const API = "https://api.cloudflare.com/client/v4";
const SECRETS_CHANGED_CODE = 10220;
const PROBES = 3;
const PROBE_GAP_MS = 8000;
const QUIET_MS = 30_000;
const MIN_AGE_MS = 75_000;
const MAX_AGE_MS = 30 * 60_000;
const MARKER = /^jb-updater:(update|rollback):([0-9a-f]{6,32}):([0-9a-f-]{36})$/;

const state = { busy: false, lastRunAt: 0 };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Probe = () => Promise<boolean>;

interface Deployment {
  created_on?: string;
  annotations?: Record<string, string>;
  versions?: { version_id: string; percentage: number }[];
}

export interface WatchdogResult {
  acted: boolean;
  reason: string;
}

/** Decides whether the newest deployment may be undone. Pure, unit-tested. */
export function rollbackTarget(latest: Deployment | undefined, now: number, runningVersionId: string | null): { to: string; from: string; runId: string } | { skip: string } {
  if (!latest) return { skip: "no deployment" };
  const match = MARKER.exec(latest.annotations?.["workers/message"] ?? "");
  if (!match) return { skip: "the newest deployment was not made by the updater" };
  const versions = latest.versions ?? [];
  const only = versions.length === 1 ? versions[0] : undefined;
  if (!only || only.percentage !== 100) return { skip: "a gradual rollout is active" };
  const age = now - Date.parse(latest.created_on ?? "");
  if (!Number.isFinite(age) || age < MIN_AGE_MS) return { skip: "the deployment is too recent to judge" };
  if (age > MAX_AGE_MS) return { skip: "the deployment is older than the watchdog window" };
  if (runningVersionId && runningVersionId !== only.version_id) return { skip: "this code is not the newest deployment" };
  const [, , runId, previous] = match;
  if (!runId || !previous) return { skip: "the newest deployment was not made by the updater" };
  if (previous === only.version_id) return { skip: "the deployment names itself as the previous version" };
  return { to: previous, from: only.version_id, runId };
}

async function undoBrokenDeployment(env: Env, doFetch: typeof fetch): Promise<WatchdogResult> {
  const token = typeof env.CLOUDFLARE_DEPLOY_TOKEN === "string" ? env.CLOUDFLARE_DEPLOY_TOKEN.trim() : "";
  const account = typeof env.CLOUDFLARE_ACCOUNT_ID === "string" ? env.CLOUDFLARE_ACCOUNT_ID.trim() : "";
  if (!token || !/^[0-9a-f]{32}$/.test(account)) return { acted: false, reason: "Cloudflare access is not configured" };
  const script = (typeof env.CLOUDFLARE_SCRIPT_NAME === "string" && env.CLOUDFLARE_SCRIPT_NAME.trim()) || "jb-router";
  const base = `${API}/accounts/${account}/workers/scripts/${encodeURIComponent(script)}/deployments`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };

  const list = await doFetch(base, { headers, signal: AbortSignal.timeout(15_000) });
  if (!list.ok) return { acted: false, reason: `Cloudflare API answered ${list.status}` };
  const body = (await list.json()) as { result?: { deployments?: Deployment[] } };
  const target = rollbackTarget(body.result?.deployments?.[0], Date.now(), env.CF_VERSION?.id ?? null);
  if ("skip" in target) return { acted: false, reason: target.skip };

  const payload = JSON.stringify({
    strategy: "percentage",
    versions: [{ version_id: target.to, percentage: 100 }],
    annotations: { "workers/message": `jb-updater:watchdog:${target.runId}:${target.from}` },
    code_update_strategy: { mode: "deferred", max_delay: 30 },
  });
  let response = await doFetch(base, { method: "POST", headers, signal: AbortSignal.timeout(20_000), body: payload });
  if (!response.ok) {
    // Code 10220: secrets changed after the previous version was created. It was
    // live minutes ago, so returning to it exactly as it was is still right.
    const text = await response.text().catch(() => "");
    if (text.includes(`"code":${SECRETS_CHANGED_CODE}`) || text.includes(`"code": ${SECRETS_CHANGED_CODE}`)) {
      response = await doFetch(`${base}?force=true`, { method: "POST", headers, signal: AbortSignal.timeout(20_000), body: payload });
    } else {
      return { acted: false, reason: `Cloudflare refused the rollback (${response.status})` };
    }
  }
  await response.body?.cancel();
  if (!response.ok) return { acted: false, reason: `Cloudflare refused the rollback (${response.status})` };
  return { acted: true, reason: `returned to version ${target.to.slice(0, 8)}` };
}

/**
 * Probes RouterCore a few times; if it stays down, tries to undo the update.
 * Safe to call often: it runs at most once per 30 seconds per isolate.
 */
export async function investigate(env: Env, probe: Probe, doFetch: typeof fetch = fetch, gapMs = PROBE_GAP_MS): Promise<WatchdogResult> {
  const now = Date.now();
  if (state.busy || now - state.lastRunAt < QUIET_MS) return { acted: false, reason: "checked recently" };
  state.busy = true;
  try {
    for (let i = 0; i < PROBES; i++) {
      if (i > 0) await sleep(gapMs);
      if (await probe().catch(() => false)) return { acted: false, reason: "RouterCore is healthy" };
    }
    const result = await undoBrokenDeployment(env, doFetch);
    console.error(`[watchdog] RouterCore failed ${PROBES} probes: ${result.acted ? "ROLLED BACK, " : "no action, "}${result.reason}`);
    return result;
  } catch (error) {
    return { acted: false, reason: error instanceof Error ? error.message : "watchdog error" };
  } finally {
    state.busy = false;
    state.lastRunAt = Date.now();
  }
}

/** Test hook. */
export function resetWatchdogForTests(): void {
  state.busy = false;
  state.lastRunAt = 0;
}
