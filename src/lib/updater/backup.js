/**
 * Pre-change safety snapshot.
 *
 * Three things are kept, all inside the Durable Object's own private database:
 *   1. A point-in-time-recovery bookmark of the SQLite database (Cloudflare
 *      keeps 30 days of history), so the data can be put back exactly.
 *   2. A logical export of the configuration (same content as "Export
 *      database"), in case a single table has to be inspected or restored.
 *   3. Fingerprints (row counts, setting keys, secret names) used after the
 *      change to prove nothing was lost.
 *
 * An update never rewrites data on its own: code and data are separate on
 * Cloudflare. The snapshot exists for the case where new code misbehaves.
 */
import { getAdapter } from "@/lib/db/driver.js";
import { getEnv, getRuntime } from "@/lib/platform/runtime.js";
import { sha256Hex } from "./encoding.js";
import { saveBackup } from "./store.js";

/** Tables whose rows are owner configuration: none may disappear in an update. */
export const CONFIG_TABLES = ["settings", "providerConnections", "providerNodes", "proxyPools", "apiKeys", "combos"];
const CONFIG_KV_SCOPES = ["modelAliases", "customModels", "pricing", "mitmAlias"];
const MANAGED_SECRET_KEYS = ["secret:JWT_SECRET", "secret:API_KEY_SECRET", "secret:MACHINE_ID_SALT", "secret:DEPLOYMENT_ID"];

export async function fingerprintData() {
  const db = await getAdapter();
  const tables = db
    .all(`SELECT name FROM sqlite_master WHERE type = 'table'`)
    .map((r) => r.name)
    .filter((name) => /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && !name.startsWith("sqlite_") && !name.startsWith("_cf_"));
  const counts = {};
  for (const table of tables) counts[table] = Number(db.get(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? 0);
  const kv = {};
  for (const scope of CONFIG_KV_SCOPES) kv[scope] = Number(db.get(`SELECT COUNT(*) AS n FROM kv WHERE scope = ?`, [scope])?.n ?? 0);

  let settings = {};
  try {
    settings = JSON.parse(db.get(`SELECT data FROM settings WHERE id = 1`)?.data || "{}");
  } catch {}
  const settingsKeys = Object.keys(settings).sort();
  const settingsHash = await sha256Hex(JSON.stringify(settingsKeys.map((k) => [k, settings[k]])));
  const passwordHash = settings.password ? await sha256Hex(String(settings.password)) : null;

  // Only a digest of the generated secrets is kept, never the values.
  const marks = MANAGED_SECRET_KEYS.map(() => "?").join(",");
  const rows = db.all(`SELECT key, value FROM _meta WHERE key IN (${marks}) ORDER BY key`, MANAGED_SECRET_KEYS);
  const managedSecrets = await sha256Hex(JSON.stringify(rows.map((r) => [r.key, r.value])));

  return { counts, kv, settingsKeys, settingsHash, passwordHash, managedSecrets, managedSecretCount: rows.length };
}

/** Names (never values) of the variables and secrets the Worker has right now. */
export function presentEnvNames(names) {
  return names.filter((name) => getEnv(name) !== undefined);
}

export async function createBackup(runId, { liveBindings = [] } = {}) {
  let bookmark = null;
  let bookmarkNote = null;
  try {
    const storage = getRuntime().storage;
    if (typeof storage.getCurrentBookmark === "function") bookmark = await storage.getCurrentBookmark();
    else bookmarkNote = "Point-in-time recovery is not available in this runtime";
  } catch (error) {
    bookmarkNote = `Point-in-time bookmark unavailable: ${String(error?.message || error).slice(0, 120)}`;
  }

  const { exportDb } = await import("@/lib/db/index.js");
  const payload = await exportDb();
  const fingerprint = await fingerprintData();
  const envNames = liveBindings.filter((b) => b.type === "secret_text" || b.type === "plain_text").map((b) => b.name);
  const summary = {
    runId,
    fingerprint,
    envNames,
    envPresent: presentEnvNames(envNames),
    hasBookmark: Boolean(bookmark),
    bookmarkNote,
  };
  const { bytes } = await saveBackup(runId, { bookmark, summary, payload });
  return { ...summary, bytes };
}

/**
 * Compares the state after a change with the snapshot taken before it.
 * @returns {{ ok: boolean, problems: string[], notes: string[] }}
 */
export function compareFingerprints(before, after) {
  const problems = [];
  const notes = [];
  for (const table of CONFIG_TABLES) {
    const a = before.counts?.[table];
    const b = after.counts?.[table];
    if (a === undefined) continue;
    if (b === undefined) problems.push(`Table ${table} is missing`);
    else if (b < a) problems.push(`Table ${table} lost rows (${a} → ${b})`);
    else notes.push(`${table}: ${b} rows`);
  }
  for (const [scope, a] of Object.entries(before.kv || {})) {
    const b = after.kv?.[scope] ?? 0;
    if (b < a) problems.push(`Stored ${scope} entries were lost (${a} → ${b})`);
  }
  const lostKeys = (before.settingsKeys || []).filter((k) => !(after.settingsKeys || []).includes(k));
  if (lostKeys.length) problems.push(`Settings were lost: ${lostKeys.slice(0, 8).join(", ")}`);
  if (before.passwordHash !== after.passwordHash) problems.push("The dashboard password changed during the operation");
  if (before.managedSecrets !== after.managedSecrets) problems.push("The generated signing secrets changed (sessions and API keys would stop working)");
  if (!problems.length) notes.push(before.settingsHash === after.settingsHash ? "Settings are identical" : "Settings kept every key (some values changed)");
  return { ok: problems.length === 0, problems, notes };
}
