import { getUpdateStatus } from "@/lib/updater/check.js";
import { actorFromRequest, audit } from "@/lib/updater/audit.js";
import { errorResponse, json } from "@/lib/updater/http.js";

// POST /api/updates/check — look at GitHub now instead of waiting for the schedule.
export async function POST(request) {
  try {
    const status = await getUpdateStatus({ force: true });
    await audit({ ...actorFromRequest(request), action: "update.checked", target: status.release ? `v${status.release.version}` : null, outcome: "info", data: { state: status.releaseState, branchAhead: status.branch?.ahead ?? null } });
    return json(status);
  } catch (error) {
    return errorResponse(error);
  }
}
