/**
 * Background jobs (driven by the RouterCore alarm — see worker/core.ts).
 *
 * A Worker has no long-lived process, so the interval timers of the original
 * project are replaced by one alarm tick that runs every job whose period has
 * elapsed. Last-run timestamps live in SQLite, so the schedule survives the
 * Durable Object being evicted from memory.
 */
import { getAdapter } from "@/lib/db/driver.js";
import { getEnv } from "./runtime.js";

export const JOB_TICK_MS = 5 * 60 * 1000;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function retentionDays(name, fallback) {
  const n = Number(getEnv(name));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** @type {{ id: string, everyMs: number, run: () => Promise<unknown> }[]} */
const JOBS = [
  {
    id: "token-refresh",
    everyMs: 5 * MINUTE,
    async run() {
      const { runBackgroundTokenRefreshTick } = await import("@/sse/services/backgroundTokenRefresh.js");
      return runBackgroundTokenRefreshTick();
    },
  },
  {
    id: "quota-auto-ping",
    everyMs: 5 * MINUTE,
    async run() {
      const { getSettings } = await import("@/lib/db/index.js");
      const { hasAnyAutoPingEnabled, runQuotaAutoPingTick } = await import("@/shared/services/quotaAutoPing");
      if (!hasAnyAutoPingEnabled(await getSettings())) return "disabled";
      return runQuotaAutoPingTick();
    },
  },
  {
    id: "retention",
    everyMs: 6 * HOUR,
    async run() {
      const db = await getAdapter();
      const usageCutoff = new Date(Date.now() - retentionDays("USAGE_RETENTION_DAYS", 90) * DAY).toISOString();
      const detailCutoff = new Date(Date.now() - retentionDays("REQUEST_DETAILS_RETENTION_DAYS", 7) * DAY).toISOString();
      const usage = db.run(`DELETE FROM usageHistory WHERE timestamp < ?`, [usageCutoff]);
      const details = db.run(`DELETE FROM requestDetails WHERE timestamp < ?`, [detailCutoff]);
      return { usageRowsDeleted: usage.changes, detailRowsDeleted: details.changes };
    },
  },
  {
    id: "connection-cleanup",
    everyMs: DAY,
    async run() {
      const { cleanupProviderConnections } = await import("@/lib/db/index.js");
      return cleanupProviderConnections();
    },
  },
  {
    id: "update-check",
    everyMs: 6 * HOUR,
    async run() {
      // Looks for a newer signed release and for new commits on the default
      // branch. It only records what it finds: installing needs the owner.
      const { getUpdateStatus } = await import("@/lib/updater/check.js");
      const status = await getUpdateStatus({ force: true });
      return { state: status.releaseState, available: status.available };
    },
  },
  {
    id: "model-catalog-sync",
    everyMs: DAY,
    async run() {
      const { syncModelCatalog, isCatalogSyncEnabled } = await import("@/lib/modelCatalog/sync.js");
      if (!isCatalogSyncEnabled()) return { skipped: "MODEL_CATALOG_SYNC=off" };
      return syncModelCatalog();
    },
  },
];

function metaKey(id) {
  return `job:${id}`;
}

export async function getJobStatus() {
  const db = await getAdapter();
  return JOBS.map((job) => {
    const row = db.get(`SELECT value FROM _meta WHERE key = ?`, [metaKey(job.id)]);
    let state = null;
    try {
      state = row ? JSON.parse(row.value) : null;
    } catch {
      state = null;
    }
    return { id: job.id, everyMs: job.everyMs, lastRunAt: state?.at || null, lastStatus: state?.status || null, lastError: state?.error || null };
  });
}

export async function runScheduledJobs({ force = false, only = null } = {}) {
  const db = await getAdapter();
  const results = [];
  for (const job of JOBS) {
    if (only && job.id !== only) continue;
    const row = db.get(`SELECT value FROM _meta WHERE key = ?`, [metaKey(job.id)]);
    let lastAt = 0;
    try {
      lastAt = row ? Date.parse(JSON.parse(row.value).at) || 0 : 0;
    } catch {
      lastAt = 0;
    }
    // 30 s tolerance so a tick that fires slightly early still runs the job.
    if (!force && Date.now() - lastAt < job.everyMs - 30_000) continue;

    const record = { at: new Date().toISOString(), status: "ok", error: null };
    try {
      await job.run();
    } catch (error) {
      record.status = "error";
      record.error = String(error?.message || error).slice(0, 300);
      console.warn(`[jobs] ${job.id} failed: ${record.error}`);
    }
    db.run(
      `INSERT INTO _meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [metaKey(job.id), JSON.stringify(record)],
    );
    results.push({ id: job.id, ...record });
  }
  return results;
}
