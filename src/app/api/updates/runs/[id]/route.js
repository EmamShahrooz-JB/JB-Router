import { getRunForDashboard } from "@/lib/updater/engine.js";
import { errorResponse, json } from "@/lib/updater/http.js";

// GET /api/updates/runs/:id — live progress while running, the full report afterwards.
export async function GET(_request, { params }) {
  try {
    const { id } = await params;
    if (!/^[0-9a-f]{8,32}$/.test(String(id))) return json({ error: "Not found", code: "not_found" }, 404);
    const run = await getRunForDashboard(id);
    if (!run) return json({ error: "Not found", code: "not_found" }, 404);
    return json({ run });
  } catch (error) {
    return errorResponse(error);
  }
}
