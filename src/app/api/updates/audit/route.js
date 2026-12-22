import { listAudit } from "@/lib/updater/audit.js";
import { errorResponse, json } from "@/lib/updater/http.js";

// GET /api/updates/audit — append-only trail of update and rollback actions.
// There is no route that edits or deletes entries.
export async function GET(request) {
  try {
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit")) || 100;
    const before = url.searchParams.get("before");
    return json({ entries: await listAudit({ limit, before: before ? Number(before) : null }) });
  } catch (error) {
    return errorResponse(error);
  }
}
