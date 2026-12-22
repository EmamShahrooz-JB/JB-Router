import { publicRun, startUpdate } from "@/lib/updater/engine.js";
import { confirmOwner, errorResponse, json, readJson } from "@/lib/updater/http.js";
import { isValidVersion, normalizeVersion } from "@/lib/updater/semver.js";

// POST /api/updates/install — the owner approves installing one specific version.
// This is the only way an update starts.
export async function POST(request) {
  try {
    const { version, password } = await readJson(request);
    if (!isValidVersion(version)) return json({ error: "A version is required", code: "bad_version" }, 400);
    const target = `v${normalizeVersion(version)}`;
    const confirmed = await confirmOwner(request, password, "update", target);
    if (!confirmed.ok) return confirmed.response;
    const run = await startUpdate({ version, actor: confirmed.actor, origin: new URL(request.url).origin });
    return json({ run: publicRun(run) }, 202);
  } catch (error) {
    return errorResponse(error);
  }
}
