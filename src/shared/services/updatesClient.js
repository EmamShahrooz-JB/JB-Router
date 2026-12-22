/**
 * Client for /api/updates. One shared status object feeds the sidebar badge,
 * the update dialog and the Version Management page, so they never disagree.
 */
import { useEffect, useSyncExternalStore } from "react";

let status = null;
let inflight = null;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

export class ApiError extends Error {
  constructor(message, { status: httpStatus, code, data } = {}) {
    super(message);
    this.status = httpStatus;
    this.code = code;
    this.data = data;
  }
}

export async function api(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("The server could not be reached", { status: 0, code: "network" });
  }
  let data = null;
  try {
    data = await response.json();
  } catch {}
  if (!response.ok) throw new ApiError(data?.error || `Request failed (${response.status})`, { status: response.status, code: data?.code, data });
  return data;
}

export function loadUpdateStatus({ force = false, refresh = false } = {}) {
  if (inflight && !force && !refresh) return inflight;
  const request = (refresh ? api("/api/updates/check", { method: "POST" }) : api("/api/updates"))
    .then((data) => {
      status = data;
      emit();
      return data;
    })
    .finally(() => {
      if (inflight === request) inflight = null;
    });
  inflight = request;
  return request;
}

export function setUpdateStatus(next) {
  status = typeof next === "function" ? next(status) : next;
  emit();
}

const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Shared update status. Loads once per page load; `null` until the first answer. */
export function useUpdateStatus({ delayMs = 0 } = {}) {
  const value = useSyncExternalStore(subscribe, () => status, () => null);
  useEffect(() => {
    if (status || inflight) return undefined;
    const timer = setTimeout(() => loadUpdateStatus().catch(() => {}), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs]);
  return value;
}

export const dismissUpdate = (version) => api("/api/updates/dismiss", { method: "POST", body: { version } });
export const installUpdate = (version, password) => api("/api/updates/install", { method: "POST", body: { version, password } });
export const rollbackTo = (versionId, password, acknowledge) => api("/api/updates/rollback", { method: "POST", body: { versionId, password, acknowledge } });
export const getRun = (id) => api(`/api/updates/runs/${id}`);
export const listRuns = () => api("/api/updates/runs");
export const listVersions = () => api("/api/updates/versions");
export const getRollbackPlan = (id) => api(`/api/updates/versions/${id}/plan`);
export const listAudit = (before) => api(`/api/updates/audit?limit=50${before ? `&before=${before}` : ""}`);
export const listBackups = () => api("/api/updates/restore-data");
export const restoreData = (runId, password) => api("/api/updates/restore-data", { method: "POST", body: { runId, password, confirm: "RESTORE" } });
export const recordRestore = (record, password) => api("/api/updates/restore-data", { method: "POST", body: { record, password } });

export const ACTIVE_STATUSES = ["queued", "running", "verifying", "rolling_back"];

export const RUN_STATUS = {
  queued: { tone: "info", icon: "schedule", label: "Queued" },
  running: { tone: "info", icon: "progress_activity", label: "In progress" },
  verifying: { tone: "info", icon: "progress_activity", label: "Checking the new version" },
  succeeded: { tone: "ok", icon: "check_circle", label: "Succeeded" },
  failed: { tone: "bad", icon: "error", label: "Failed, nothing was changed" },
  rolling_back: { tone: "warn", icon: "progress_activity", label: "Returning to the previous version" },
  rolled_back: { tone: "warn", icon: "undo", label: "Failed, previous version restored" },
  rollback_failed: { tone: "bad", icon: "error", label: "Failed, automatic rollback also failed" },
  superseded: { tone: "muted", icon: "block", label: "Superseded" },
};

export function formatDuration(ms) {
  if (ms == null || Number.isNaN(ms)) return "—";
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

export const shortId = (id) => (id ? String(id).slice(0, 8) : "—");
