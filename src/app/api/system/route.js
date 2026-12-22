import { getAppInfo, getRuntimeInfo, getVersionStatus } from "@/lib/platform/appInfo.js";
import { describeSecrets } from "@/lib/platform/secrets.js";
import { getJobStatus } from "@/lib/platform/jobs.js";
import { getAdapter } from "@/lib/db/driver.js";
import { PLATFORM_FEATURES, UNSUPPORTED_PROVIDERS } from "open-sse/config/platformSupport.js";
import { getEnv } from "@/lib/platform/runtime.js";
import { getConsistentMachineId } from "@/shared/utils/machineId";

async function getStorageStats() {
  try {
    const db = await getAdapter();
    const count = (table) => db.get(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? 0;
    // appliedSchemaVersion is the table layout (SCHEMA_VERSION); schemaVersion counts data migrations.
    const schema = (db.get(`SELECT value FROM _meta WHERE key = 'appliedSchemaVersion'`) ?? db.get(`SELECT value FROM _meta WHERE key = 'schemaVersion'`))?.value ?? null;
    return {
      schemaVersion: schema ? Number(schema) || schema : null,
      providerConnections: count("providerConnections"),
      apiKeys: count("apiKeys"),
      combos: count("combos"),
      usageRows: count("usageHistory"),
      sizeBytes: Number.isFinite(db.sizeBytes) ? db.sizeBytes : null,
    };
  } catch {
    return null;
  }
}

// GET /api/system — everything the JB-Router / About pages show.
// Secrets are described by NAME and SOURCE only; values never leave the server.
export async function GET(request) {
  const force = new URL(request.url).searchParams.get("refresh") === "1";
  const [version, jobs, storage, machineId] = await Promise.all([
    getVersionStatus({ force }),
    getJobStatus(),
    getStorageStats(),
    getConsistentMachineId(),
  ]);
  const info = getAppInfo();
  return Response.json(
    {
      app: {
        name: info.name,
        tagline: info.tagline,
        description: info.description,
        creator: info.creator,
        developer: info.developer,
        status: info.status,
        license: info.license,
        repository: info.repository,
        platform: info.platform,
        upstream: info.upstream,
      },
      version,
      // Non-secret, salted identifier of this deployment (prefix of generated API keys).
      machineId,
      runtime: getRuntimeInfo(),
      storage,
      jobs,
      secrets: describeSecrets(),
      config: {
        requestLogs: String(getEnv("ENABLE_REQUEST_LOGS") || "false") === "true",
        usageRetentionDays: Number(getEnv("USAGE_RETENTION_DAYS")) || null,
        requestDetailsRetentionDays: Number(getEnv("REQUEST_DETAILS_RETENTION_DAYS")) || null,
        allowDisableLogin: String(getEnv("ALLOW_DISABLE_LOGIN") || "false") === "true",
        baseUrlConfigured: !!getEnv("BASE_URL"),
      },
      features: PLATFORM_FEATURES,
      unsupportedProviders: UNSUPPORTED_PROVIDERS,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
