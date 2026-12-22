import { getUpdateStatus } from "@/lib/updater/check.js";
import { errorResponse, json } from "@/lib/updater/http.js";

// GET /api/updates — installed build, newest verified release, branch state, readiness.
export async function GET(request) {
  try {
    const force = new URL(request.url).searchParams.get("refresh") === "1";
    return json(await getUpdateStatus({ force }));
  } catch (error) {
    return errorResponse(error);
  }
}
