/**
 * Health and function checks run after a version change, by the code that is
 * now running. A check either passed, failed, or could not run ("skipped");
 * only failures of critical checks fail the change.
 */
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { getAdapter } from "@/lib/db/driver.js";
import { getRuntime } from "@/lib/platform/runtime.js";
import { getRunningBuild } from "./config.js";
import { compareFingerprints, fingerprintData, presentEnvNames } from "./backup.js";
import { activeVersionId, listDeployments } from "./cloudflare.js";

const CORE_TABLES = ["_meta", "settings", "providerConnections", "apiKeys", "combos", "kv", "usageHistory", "updateRuns", "auditLog"];

async function timed(id, title, critical, fn) {
  const started = Date.now();
  try {
    const result = await fn();
    const skipped = result && result.skipped;
    return { id, title, critical, ok: skipped ? null : true, status: skipped ? "skipped" : "passed", detail: (result && result.detail) || (typeof result === "string" ? result : ""), ms: Date.now() - started };
  } catch (error) {
    return { id, title, critical, ok: false, status: "failed", detail: String(error?.message || error).slice(0, 400), ms: Date.now() - started };
  }
}

async function internalJson(path, init) {
  const { internalFetch } = getRuntime();
  if (typeof internalFetch !== "function") throw new Error("The internal dispatcher is not available");
  const response = await internalFetch(path, init);
  const text = await response.text();
  if (response.status !== 200) throw new Error(`${path} answered ${response.status}: ${text.slice(0, 160)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${path} did not return JSON`);
  }
}

/**
 * @param {{
 *   expect: { version?: string|null, commit?: string|null, cfVersionId?: string|null },
 *   backup?: object|null,
 *   origin?: string|null,
 *   config?: object|null,
 *   fetch?: typeof fetch,
 * }} input
 */
export async function runHealthChecks({ expect, backup = null, origin = null, config = null, fetch: doFetch = fetch }) {
  const checks = [];
  const running = getRunningBuild();

  checks.push(
    await timed("runtime.version", "The expected build is running", true, () => {
      if (expect.cfVersionId && running.cfVersionId && running.cfVersionId !== expect.cfVersionId) {
        throw new Error(`Running Cloudflare version ${running.cfVersionId.slice(0, 8)}, expected ${expect.cfVersionId.slice(0, 8)}`);
      }
      if (expect.version && running.version !== expect.version) throw new Error(`Running v${running.version}, expected v${expect.version}`);
      if (expect.commit && running.commit && !String(expect.commit).startsWith(running.commit) && !running.commit.startsWith(String(expect.commit))) {
        throw new Error(`Running commit ${running.commit}, expected ${String(expect.commit).slice(0, 7)}`);
      }
      return `v${running.version}${running.commit ? ` (${running.commit})` : ""}${running.cfVersionId ? `, Cloudflare version ${running.cfVersionId.slice(0, 8)}` : ""}`;
    }),
  );

  checks.push(
    await timed("database.schema", "Database opens and its tables exist", true, async () => {
      const db = await getAdapter();
      const names = new Set(db.all(`SELECT name FROM sqlite_master WHERE type = 'table'`).map((r) => r.name));
      const missing = CORE_TABLES.filter((t) => !names.has(t));
      if (missing.length) throw new Error(`Missing tables: ${missing.join(", ")}`);
      return `${names.size} tables, ${Math.round((db.sizeBytes || 0) / 1024)} KB`;
    }),
  );

  checks.push(
    await timed("database.write", "Database accepts writes", true, async () => {
      const db = await getAdapter();
      const key = "updater:healthProbe";
      const value = `${Date.now()}`;
      db.run(`INSERT INTO _meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [key, value]);
      const read = db.get(`SELECT value FROM _meta WHERE key = ?`, [key])?.value;
      db.run(`DELETE FROM _meta WHERE key = ?`, [key]);
      if (read !== value) throw new Error("A value read back differently than it was written");
      return "write, read and delete succeeded";
    }),
  );

  if (backup?.fingerprint) {
    checks.push(
      await timed("data.preserved", "Settings and stored data are intact", true, async () => {
        const result = compareFingerprints(backup.fingerprint, await fingerprintData());
        if (!result.ok) throw new Error(result.problems.join("; "));
        return result.notes.join("; ");
      }),
    );
    checks.push(
      await timed("secrets.preserved", "Secrets and variables are still present", true, () => {
        const before = backup.envPresent || [];
        const now = presentEnvNames(before);
        const lost = before.filter((name) => !now.includes(name));
        if (lost.length) throw new Error(`No longer set: ${lost.join(", ")}`);
        return `${now.length} of ${before.length} present (values are never read)`;
      }),
    );
  }

  checks.push(
    await timed("api.health", "Health endpoint answers", true, async () => {
      const body = await internalJson("/api/health");
      if (body?.ok !== true) throw new Error("/api/health did not report ok");
      return "200 ok";
    }),
  );
  checks.push(
    await timed("api.version", "Version endpoint reports the running build", true, async () => {
      const body = await internalJson("/api/version");
      if (body?.installedVersion !== APP_INFO.version) throw new Error(`Reports v${body?.installedVersion}`);
      return `v${body.installedVersion}`;
    }),
  );
  checks.push(await timed("api.settings", "Settings API answers", true, async () => `${Object.keys(await internalJson("/api/settings")).length} settings`));
  checks.push(
    await timed("api.providers", "Provider connections load", true, async () => {
      const body = await internalJson("/api/providers");
      const list = Array.isArray(body) ? body : body?.connections || body?.providers || [];
      return `${Array.isArray(list) ? list.length : 0} connections`;
    }),
  );
  checks.push(
    await timed("api.gateway", "Gateway model list answers (/v1/models)", true, async () => {
      const body = await internalJson("/api/v1/models");
      return `${Array.isArray(body?.data) ? body.data.length : 0} models`;
    }),
  );
  checks.push(await timed("api.system", "Diagnostics API answers", false, async () => `storage schema v${(await internalJson("/api/system"))?.storage?.schemaVersion ?? "?"}`));

  if (origin && /^https:\/\//.test(origin)) {
    checks.push(
      await timed("edge.dashboard", "Dashboard is served at the public address", false, async () => {
        let response;
        try {
          response = await doFetch(`${origin}/`, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "JB-Router-HealthCheck" } });
        } catch (error) {
          return { skipped: true, detail: `A Worker cannot always call its own address (${String(error?.message || "network error").slice(0, 80)}); the browser verifies this instead` };
        }
        const text = await response.text();
        if (response.status >= 500 && /error code: 10\d\d|1042/.test(text)) return { skipped: true, detail: "Cloudflare does not let this Worker call its own address; the browser verifies this instead" };
        if (response.status !== 200) throw new Error(`GET / answered ${response.status}`);
        if (!/<div id="root"|<script/i.test(text)) throw new Error("GET / did not return the dashboard");
        return `200, ${text.length} bytes`;
      }),
    );
    checks.push(
      await timed("edge.api", "API answers through the edge Worker", false, async () => {
        let response;
        try {
          response = await doFetch(`${origin}/api/health`, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "JB-Router-HealthCheck" } });
        } catch (error) {
          return { skipped: true, detail: "Self-request not possible; the browser verifies this instead" };
        }
        const text = await response.text();
        if (response.status >= 500 && /error code: 10\d\d|1042/.test(text)) return { skipped: true, detail: "Self-request not possible; the browser verifies this instead" };
        if (response.status !== 200) throw new Error(`GET /api/health answered ${response.status}`);
        return "200 ok";
      }),
    );
  }

  if (config?.token && config?.accountId && expect.cfVersionId) {
    checks.push(
      await timed("cloudflare.deployment", "Cloudflare routes all traffic to this version", true, async () => {
        const active = activeVersionId(await listDeployments(config));
        if (active !== expect.cfVersionId) throw new Error(`Active version is ${active ? active.slice(0, 8) : "a split rollout"}, expected ${expect.cfVersionId.slice(0, 8)}`);
        return `100% → ${active.slice(0, 8)}`;
      }),
    );
  }

  const failed = checks.filter((c) => c.status === "failed" && c.critical);
  return {
    ok: failed.length === 0,
    at: new Date().toISOString(),
    passed: checks.filter((c) => c.status === "passed").length,
    failed: checks.filter((c) => c.status === "failed").length,
    skipped: checks.filter((c) => c.status === "skipped").length,
    checks,
    summary: failed.length ? failed.map((c) => `${c.title}: ${c.detail}`).join("; ") : "All critical checks passed",
  };
}
