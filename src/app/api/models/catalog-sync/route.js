import { NextResponse } from "next/server";
import { getSyncState, restoreCatalogSyncState, syncModelCatalog } from "@/lib/modelCatalog/sync.js";
import { CATALOG_FILE } from "open-sse/providers/catalogOverride.js";
import { readJsonBlob, statBlob } from "@/lib/platform/blobStore.js";

// GET /api/models/catalog-sync - Sync status and what the catalog currently holds
export async function GET() {
  if (!getSyncState().lastSync) restoreCatalogSyncState();
  const state = getSyncState();
  let catalog = null;
  try {
    const parsed = readJsonBlob(CATALOG_FILE);
    if (parsed) {
      catalog = {
        syncedAt: parsed.syncedAt,
        models: Object.keys(parsed.models || {}).length,
        providers: Object.keys(parsed.providers || {}).length,
        bytes: statBlob(CATALOG_FILE)?.size ?? 0,
      };
    }
  } catch {
    catalog = null;
  }
  return NextResponse.json({ ...state, catalog });
}

// POST /api/models/catalog-sync - Run a sync now instead of waiting for the schedule
export async function POST() {
  if (!getSyncState().lastSync) restoreCatalogSyncState();
  const result = await syncModelCatalog();
  if (!result) {
    return NextResponse.json({ error: getSyncState().lastError || "sync in progress" }, { status: 503 });
  }
  return NextResponse.json({ success: true, result });
}
