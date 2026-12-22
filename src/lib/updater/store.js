/** Persistence for update runs, known versions, backups and the audit log. */
import { getAdapter } from "@/lib/db/driver.js";
import { randomToken } from "./encoding.js";

const parse = (text, fallback) => {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
};

export const ACTIVE_STATUSES = ["queued", "running", "verifying", "rolling_back"];
export const FINAL_STATUSES = ["succeeded", "failed", "rolled_back", "rollback_failed", "superseded"];

function rowToRun(row) {
  if (!row) return null;
  return { ...parse(row.data, {}), id: row.id, kind: row.kind, status: row.status, fromVersion: row.fromVersion, toVersion: row.toVersion, startedAt: row.startedAt, finishedAt: row.finishedAt, updatedAt: row.updatedAt };
}

export function newRunId() {
  return randomToken(8);
}

export async function saveRun(run) {
  const db = await getAdapter();
  const { id, kind, status, fromVersion, toVersion, startedAt, finishedAt, ...rest } = run;
  const updatedAt = new Date().toISOString();
  run.updatedAt = updatedAt;
  delete rest.updatedAt;
  db.run(
    `INSERT INTO updateRuns(id, kind, status, fromVersion, toVersion, startedAt, finishedAt, updatedAt, data) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET status = excluded.status, fromVersion = excluded.fromVersion, toVersion = excluded.toVersion, finishedAt = excluded.finishedAt, updatedAt = excluded.updatedAt, data = excluded.data`,
    [id, kind, status, fromVersion ?? null, toVersion ?? null, startedAt, finishedAt ?? null, updatedAt, JSON.stringify(rest)],
  );
  return run;
}

export async function getRun(id) {
  const db = await getAdapter();
  return rowToRun(db.get(`SELECT * FROM updateRuns WHERE id = ?`, [String(id)]));
}

export async function getActiveRun() {
  const db = await getAdapter();
  const marks = ACTIVE_STATUSES.map(() => "?").join(",");
  return rowToRun(db.get(`SELECT * FROM updateRuns WHERE status IN (${marks}) ORDER BY startedAt DESC LIMIT 1`, ACTIVE_STATUSES));
}

export async function listRuns(limit = 30) {
  const db = await getAdapter();
  return db.all(`SELECT * FROM updateRuns ORDER BY startedAt DESC LIMIT ?`, [Math.min(Math.max(1, limit | 0), 200)]).map(rowToRun);
}

/** The newest run that ended with the service healthy on its target version. */
export async function getLastSuccessfulRun() {
  const db = await getAdapter();
  return rowToRun(db.get(`SELECT * FROM updateRuns WHERE status = 'succeeded' ORDER BY startedAt DESC LIMIT 1`));
}

// ── Versions this installation has seen running ────────────────────────────

export async function recordVersion({ cfVersionId, appVersion = null, commit = null, source, data = {} }) {
  if (!cfVersionId) return;
  const db = await getAdapter();
  const existing = db.get(`SELECT * FROM deployedVersions WHERE cfVersionId = ?`, [cfVersionId]);
  if (existing) {
    const merged = { ...parse(existing.data, {}), ...data };
    db.run(`UPDATE deployedVersions SET appVersion = COALESCE(?, appVersion), commitSha = COALESCE(?, commitSha), data = ? WHERE cfVersionId = ?`, [appVersion, commit, JSON.stringify(merged), cfVersionId]);
    return;
  }
  db.run(`INSERT INTO deployedVersions(cfVersionId, appVersion, commitSha, source, createdAt, data) VALUES(?, ?, ?, ?, ?, ?)`, [
    cfVersionId,
    appVersion,
    commit,
    source,
    new Date().toISOString(),
    JSON.stringify(data),
  ]);
}

export async function getKnownVersion(cfVersionId) {
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM deployedVersions WHERE cfVersionId = ?`, [String(cfVersionId)]);
  return row ? { cfVersionId: row.cfVersionId, appVersion: row.appVersion, commit: row.commitSha, source: row.source, createdAt: row.createdAt, ...parse(row.data, {}) } : null;
}

export async function listKnownVersions() {
  const db = await getAdapter();
  return db.all(`SELECT * FROM deployedVersions ORDER BY createdAt DESC LIMIT 300`).map((row) => ({
    cfVersionId: row.cfVersionId,
    appVersion: row.appVersion,
    commit: row.commitSha,
    source: row.source,
    createdAt: row.createdAt,
    ...parse(row.data, {}),
  }));
}

// ── Backups ────────────────────────────────────────────────────────────────

const CHUNK = 256 * 1024;
const KEEP_BACKUPS = 5;

export async function saveBackup(id, { bookmark = null, summary, payload }) {
  const db = await getAdapter();
  const text = JSON.stringify(payload);
  db.transaction(() => {
    db.run(`DELETE FROM updateBackupChunks WHERE backupId = ?`, [id]);
    db.run(`INSERT INTO updateBackups(id, createdAt, bookmark, data) VALUES(?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET createdAt = excluded.createdAt, bookmark = excluded.bookmark, data = excluded.data`, [
      id,
      new Date().toISOString(),
      bookmark,
      JSON.stringify({ ...summary, bytes: text.length }),
    ]);
    for (let seq = 0, at = 0; at < text.length; seq++, at += CHUNK) {
      db.run(`INSERT INTO updateBackupChunks(backupId, seq, chunk) VALUES(?, ?, ?)`, [id, seq, text.slice(at, at + CHUNK)]);
    }
    // Keep the newest few; older snapshots only cost storage.
    const stale = db.all(`SELECT id FROM updateBackups ORDER BY createdAt DESC LIMIT -1 OFFSET ?`, [KEEP_BACKUPS]);
    for (const row of stale) {
      db.run(`DELETE FROM updateBackupChunks WHERE backupId = ?`, [row.id]);
      db.run(`DELETE FROM updateBackups WHERE id = ?`, [row.id]);
    }
  });
  return { bytes: text.length };
}

export async function getBackup(id, { withPayload = false } = {}) {
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM updateBackups WHERE id = ?`, [String(id)]);
  if (!row) return null;
  const out = { id: row.id, createdAt: row.createdAt, bookmark: row.bookmark, ...parse(row.data, {}) };
  if (withPayload) {
    const text = db.all(`SELECT chunk FROM updateBackupChunks WHERE backupId = ? ORDER BY seq`, [row.id]).map((r) => r.chunk).join("");
    out.payload = parse(text, null);
  }
  return out;
}

export async function listBackups() {
  const db = await getAdapter();
  return db.all(`SELECT * FROM updateBackups ORDER BY createdAt DESC`).map((row) => ({ id: row.id, createdAt: row.createdAt, hasBookmark: Boolean(row.bookmark), ...parse(row.data, {}) }));
}

// ── Small key/value state (dismissed versions, cached checks) ──────────────

export async function getState(key, fallback = null) {
  const db = await getAdapter();
  const row = db.get(`SELECT value FROM _meta WHERE key = ?`, [`updater:${key}`]);
  return row ? parse(row.value, fallback) : fallback;
}

export async function setState(key, value) {
  const db = await getAdapter();
  db.run(`INSERT INTO _meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [`updater:${key}`, JSON.stringify(value)]);
}
