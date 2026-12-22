import { planRollback } from "@/lib/updater/engine.js";
import { errorResponse, json } from "@/lib/updater/http.js";

// GET /api/updates/versions/:id/plan — what rolling back to this version would do.
// Read-only: nothing changes until POST /api/updates/rollback.
export async function GET(_request, { params }) {
  try {
    const { id } = await params;
    return json(await planRollback(String(id)));
  } catch (error) {
    return errorResponse(error);
  }
}
