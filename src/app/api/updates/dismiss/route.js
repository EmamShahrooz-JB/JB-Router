import { dismissUpdate } from "@/lib/updater/check.js";
import { actorFromRequest } from "@/lib/updater/audit.js";
import { errorResponse, json, readJson } from "@/lib/updater/http.js";
import { isValidVersion, normalizeVersion } from "@/lib/updater/semver.js";

// POST /api/updates/dismiss — "Not now". Nothing is installed.
export async function POST(request) {
  try {
    const { version } = await readJson(request);
    if (!isValidVersion(version)) return json({ error: "A version is required", code: "bad_version" }, 400);
    return json(await dismissUpdate(normalizeVersion(version), actorFromRequest(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
