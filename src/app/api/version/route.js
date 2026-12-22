import { getVersionStatus } from "@/lib/platform/appInfo.js";

// GET /api/version — installed vs. latest verified release.
// Public route. The answer is cached for hours, so calling it repeatedly does not
// make this Worker call GitHub; forcing a new lookup needs a session
// (POST /api/updates/check).
export async function GET() {
  const status = await getVersionStatus();
  return Response.json(status, { headers: { "Cache-Control": "no-store" } });
}
