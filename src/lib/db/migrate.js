/**
 * Schema bootstrap + migrations for the Durable Object SQLite database.
 *
 * 1. Versioned migrations (./migrations) for destructive / data-shaping changes.
 * 2. Declarative additive sync from ./schema.js (new tables, columns, indexes).
 *
 * Runs once per Durable Object activation; every step is idempotent.
 */
import { TABLES, buildCreateTableSql, SCHEMA_VERSION } from "./schema.js";
import { MIGRATIONS, latestVersion } from "./migrations/index.js";
import { getMetaSync, setMetaSync } from "./helpers/metaStore.js";
import { getAppVersion } from "./version.js";

const migratedAdapters = new WeakSet();

function runVersionedMigrations(adapter) {
  const current = parseInt(getMetaSync(adapter, "schemaVersion", "0"), 10) || 0;
  const target = latestVersion();
  if (current >= target) return { applied: 0, from: current, to: current };

  const pending = MIGRATIONS.filter((m) => m.version > current);
  let lastApplied = current;
  for (const m of pending) {
    adapter.transaction(() => {
      m.up(adapter);
      setMetaSync(adapter, "schemaVersion", m.version);
    });
    lastApplied = m.version;
    console.log(`[DB][migrate] applied #${m.version} ${m.name}`);
  }
  return { applied: pending.length, from: current, to: lastApplied };
}

function syncSchemaFromTables(adapter) {
  for (const [tableName, def] of Object.entries(TABLES)) {
    adapter.exec(buildCreateTableSql(tableName, def));

    const existing = adapter.all(`PRAGMA table_info(${tableName})`);
    const existingNames = new Set(existing.map((r) => r.name));
    for (const [colName, colDef] of Object.entries(def.columns)) {
      if (existingNames.has(colName)) continue;
      // ALTER TABLE ADD COLUMN can't carry PRIMARY KEY / UNIQUE constraints.
      const safeDef = colDef.replace(/PRIMARY KEY( AUTOINCREMENT)?/i, "").replace(/UNIQUE/i, "").trim();
      try {
        adapter.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${safeDef}`);
        console.log(`[DB][sync] +column ${tableName}.${colName}`);
      } catch (e) {
        console.warn(`[DB][sync] add column ${tableName}.${colName} failed: ${e.message}`);
      }
    }

    for (const idx of def.indexes || []) {
      try {
        adapter.exec(idx);
      } catch {
        /* index already exists with a different definition — keep the old one */
      }
    }
  }
}

export async function runMigrationOnce(adapter) {
  if (migratedAdapters.has(adapter)) return;
  migratedAdapters.add(adapter);

  adapter.exec(buildCreateTableSql("_meta", TABLES._meta));

  const storedSchemaVer = parseInt(getMetaSync(adapter, "appliedSchemaVersion", "0"), 10) || 0;
  const storedAppVer = getMetaSync(adapter, "appVersion", "");
  const appVersion = getAppVersion();

  // Skip the (cheap but non-zero) schema walk when nothing changed since the
  // last activation of this Durable Object.
  if (storedSchemaVer === SCHEMA_VERSION && storedAppVer === appVersion) return;

  const info = runVersionedMigrations(adapter);
  syncSchemaFromTables(adapter);

  adapter.transaction(() => {
    setMetaSync(adapter, "appliedSchemaVersion", SCHEMA_VERSION);
    if (!getMetaSync(adapter, "firstInstalledVersion", "")) {
      setMetaSync(adapter, "firstInstalledVersion", appVersion);
      setMetaSync(adapter, "firstInstalledAt", new Date().toISOString());
    }
    if (storedAppVer !== appVersion) {
      if (storedAppVer) setMetaSync(adapter, "previousAppVersion", storedAppVer);
      setMetaSync(adapter, "appVersion", appVersion);
      setMetaSync(adapter, "appVersionInstalledAt", new Date().toISOString());
    }
  });

  console.log(`[DB][migrate] schema v${SCHEMA_VERSION} ready (migrations applied: ${info.applied}, app v${appVersion})`);
}
