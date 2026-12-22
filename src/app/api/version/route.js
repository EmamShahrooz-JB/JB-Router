import { getVersionStatus } from "@/lib/platform/appInfo.js";

// GET /api/version — installed vs. latest published release.
export async function GET(request) {
  const force = new URL(request.url).searchParams.get("refresh") === "1";
  const status = await getVersionStatus({ force });
  return Response.json(status, { headers: { "Cache-Control": "no-store" } });
}
