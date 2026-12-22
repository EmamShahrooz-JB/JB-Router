import { publicRun, startRollback } from "@/lib/updater/engine.js";
import { confirmOwner, errorResponse, json, readJson } from "@/lib/updater/http.js";

// POST /api/updates/rollback — the owner approves returning to one stored version.
export async function POST(request) {
  try {
    const { versionId, password, acknowledge } = await readJson(request);
    if (typeof versionId !== "string" || !/^[0-9a-f-]{36}$/.test(versionId)) return json({ error: "A version id is required", code: "bad_version" }, 400);
    const confirmed = await confirmOwner(request, password, "rollback", versionId);
    if (!confirmed.ok) return confirmed.response;
    const run = await startRollback({ versionId, actor: confirmed.actor, origin: new URL(request.url).origin, acknowledge: acknowledge === true });
    return json({ run: publicRun(run) }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
