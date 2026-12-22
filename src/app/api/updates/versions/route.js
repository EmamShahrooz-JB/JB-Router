import { listVersionHistory } from "@/lib/updater/engine.js";
import { errorResponse, json } from "@/lib/updater/http.js";

// GET /api/updates/versions — versions Cloudflare stores for this Worker.
export async function GET() {
  try {
    return json(await listVersionHistory());
  } catch (error) {
    return errorResponse(error);
  }
}
