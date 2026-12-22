/**
 * Storage driver — Durable Object SQLite.
 *
 * The repositories in ./repos/* are written against a tiny synchronous adapter
 * contract ({ run, get, all, exec, transaction }). On Cloudflare the only SQL
 * engine that offers synchronous statements AND real (interactive, atomic)
 * transactions is the SQLite database embedded in a Durable Object, so that is
 * what backs the adapter. See docs/ARCHITECTURE.md → "Why Durable Object SQLite".
 */
import { getRuntime } from "@/lib/platform/runtime.js";
import { stripNullBytes } from "./helpers/nullBytes.js";

const state = (globalThis.__JB_DB_STATE__ ??= { instance: null, initPromise: null });

function toBinding(value) {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return stripNullBytes(value);
  return value;
}

function bindings(params) {
  if (params === undefined || params === null) return [];
  return (Array.isArray(params) ? params : [params]).map(toBinding);
}

/**
 * @param {object | (() => object)} storageOrGetter Durable Object storage
 *   (ctx.storage) or a function returning the storage of the *current* object.
 *
 * The storage handle is looked up on every call instead of being captured.
 * Cloudflare may evict a Durable Object and construct it again inside the same
 * isolate; module state (this adapter included) survives that, but the old
 * `ctx.storage` does not — using it throws "Cannot perform I/O on behalf of a
 * different Durable Object". Resolving it late keeps the cached adapter valid.
 */
export function createDurableSqliteAdapter(storageOrGetter) {
  const getStorage = typeof storageOrGetter === "function" ? storageOrGetter : () => storageOrGetter;
  const getSql = () => getStorage().sql;

  const adapter = {
    driver: "durable-object-sqlite",
    run(query, params = []) {
      const sql = getSql();
      const cursor = sql.exec(query, ...bindings(params));
      cursor.toArray(); // drain → guarantees the statement fully executed
      const meta = sql.exec("SELECT changes() AS changes, last_insert_rowid() AS id").one();
      return { changes: Number(meta.changes ?? 0), lastInsertRowid: Number(meta.id ?? 0) };
    },
    get(query, params = []) {
      const rows = getSql().exec(query, ...bindings(params)).toArray();
      return rows.length ? rows[0] : undefined;
    },
    all(query, params = []) {
      return getSql().exec(query, ...bindings(params)).toArray();
    },
    exec(query) {
      getSql().exec(query).toArray();
    },
    /** Synchronous, atomic transaction (nested calls become savepoints). */
    transaction(fn) {
      return getStorage().transactionSync(fn);
    },
    checkpoint() {},
    close() {},
    /** Size of the SQLite database in bytes. */
    get sizeBytes() {
      return Number(getSql().databaseSize ?? 0);
    },
    get raw() {
      return getSql();
    },
  };
  return adapter;
}

async function initAdapter() {
  const adapter = createDurableSqliteAdapter(() => getRuntime().storage);
  const { runMigrationOnce } = await import("./migrate.js");
  await runMigrationOnce(adapter);
  return adapter;
}

export async function getAdapter() {
  if (state.instance) return state.instance;
  if (!state.initPromise) {
    state.initPromise = initAdapter()
      .then((a) => {
        state.instance = a;
        return a;
      })
      .catch((err) => {
        state.initPromise = null; // allow retry on next request
        throw err;
      });
  }
  return state.initPromise;
}

export function getAdapterSync() {
  if (!state.instance) throw new Error("[DB] adapter not initialized — await getAdapter() first");
  return state.instance;
}

/** Test hook: drop the cached adapter (used by unit tests). */
export function __resetAdapterForTests() {
  state.instance = null;
  state.initPromise = null;
}
