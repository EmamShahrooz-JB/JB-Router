import { getPublicAbout } from "@/lib/platform/appInfo.js";

// GET /api/about — public product identity (no version, no runtime details).
export async function GET() {
  return Response.json(getPublicAbout(), { headers: { "Cache-Control": "public, max-age=300" } });
}
