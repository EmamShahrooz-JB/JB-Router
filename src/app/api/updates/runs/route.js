import { publicRun } from "@/lib/updater/engine.js";
import { listRuns } from "@/lib/updater/store.js";
import { errorResponse, json } from "@/lib/updater/http.js";

// GET /api/updates/runs — history of updates and rollbacks (newest first).
export async function GET() {
  try {
    const runs = await listRuns(40);
    return json({
      runs: runs.map((run) => {
        const { steps, target, health, compatibility, backup, report, ...summary } = publicRun(run);
        return { ...summary, durationMs: report?.durationMs ?? null, failure: report?.failure ?? run.error ?? null };
      }),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
