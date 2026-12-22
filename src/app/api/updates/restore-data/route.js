import { restoreDataBefore } from "@/lib/updater/engine.js";
import { audit } from "@/lib/updater/audit.js";
import { listBackups } from "@/lib/updater/store.js";
import { confirmOwner, errorResponse, json, readJson } from "@/lib/updater/http.js";

// GET /api/updates/restore-data — snapshots taken before updates and rollbacks.
export async function GET() {
  try {
    const backups = await listBackups();
    return json({ backups: backups.map(({ fingerprint, envNames, envPresent, ...rest }) => ({ ...rest, tables: fingerprint?.counts || null, secretsAndVariables: envPresent?.length ?? 0 })) });
  } catch (error) {
    return errorResponse(error);
  }
}

// POST /api/updates/restore-data
//   { runId, password, confirm: "RESTORE" }  → puts the database back to the moment before that run.
//   { record: {...}, password }             → after the restart, writes the audit entry the restore erased.
export async function POST(request) {
  try {
    const { runId, password, confirm, record } = await readJson(request);
    if (record && typeof record === "object") {
      const confirmed = await confirmOwner(request, password, "data.restore", String(record.runId || ""));
      if (!confirmed.ok) return confirmed.response;
      await audit({ ...confirmed.actor, action: "data.restored", target: String(record.runId || "").slice(0, 40), outcome: "ok", data: { snapshotFrom: String(record.createdAt || "").slice(0, 40), note: "Database returned to the snapshot taken before this run; later entries were discarded by the restore" } });
      return json({ recorded: true });
    }
    if (typeof runId !== "string" || !/^[0-9a-f]{8,32}$/.test(runId)) return json({ error: "A run id is required", code: "bad_run" }, 400);
    if (confirm !== "RESTORE") return json({ error: 'Type RESTORE to confirm', code: "confirmation_required" }, 400);
    const confirmed = await confirmOwner(request, password, "data.restore", runId);
    if (!confirmed.ok) return confirmed.response;
    await audit({ ...confirmed.actor, action: "data.restore_requested", target: runId, outcome: "ok" });
    console.warn(`[updates] database restore to the snapshot of run ${runId} requested by the owner`);
    await restoreDataBefore(runId);
    return json({ restoring: true, runId }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
