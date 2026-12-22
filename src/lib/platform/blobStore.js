/**
 * Small "file" store on top of the Durable Object's SQLite `kv` table.
 *
 * The desktop edition keeps a handful of JSON documents on disk (synced model
 * catalog, translator scratch files). Workers has no persistent file system, so
 * those documents live here instead. Values are split into chunks because a
 * single SQLite row in a Durable Object is limited to 2 MB.
 *
 * All functions are synchronous (DO SQLite is synchronous), which lets
 * hot-path readers such as the capability lookup stay synchronous too.
 */
import { getAdapterSync } from "@/lib/db/driver.js";

const SCOPE = "blob";
const CHUNK_CHARS = 400_000; // ≤ 1.6 MB even for 4-byte UTF-8 characters
const MAX_BLOB_CHARS = 24_000_000;
const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/;

function assertName(name) {
  if (typeof name !== "string" || !NAME_PATTERN.test(name)) throw new Error("Invalid blob name");
}

function db() {
  const adapter = getAdapterSync();
  if (!adapter) throw new Error("Storage is not initialised");
  return adapter;
}

/** @returns {{ chunks: number, size: number, updatedAt: number } | null} */
export function statBlob(name) {
  assertName(name);
  const row = db().get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, `${name}#meta`]);
  if (!row) return null;
  try {
    const meta = JSON.parse(row.value);
    return Number.isInteger(meta?.chunks) ? meta : null;
  } catch {
    return null;
  }
}

/** @returns {string | null} */
export function readBlob(name) {
  const meta = statBlob(name);
  if (!meta) return null;
  const adapter = db();
  let out = "";
  for (let i = 0; i < meta.chunks; i++) {
    const row = adapter.get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, `${name}#${i}`]);
    if (!row) return null; // torn write can't happen (transaction) — treat as missing
    out += row.value;
  }
  return out;
}

export function readJsonBlob(name, fallback = null) {
  const text = readBlob(name);
  if (text === null) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/** Atomically replace the blob. Returns its new metadata. */
export function writeBlob(name, text) {
  assertName(name);
  if (typeof text !== "string") throw new Error("Blob content must be a string");
  if (text.length > MAX_BLOB_CHARS) throw new Error("Blob too large");
  const adapter = db();
  const chunks = Math.max(1, Math.ceil(text.length / CHUNK_CHARS));
  const meta = { chunks, size: text.length, updatedAt: Date.now() };
  const upsert = `INSERT INTO kv(scope, key, value) VALUES(?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`;
  adapter.transaction(() => {
    adapter.run(`DELETE FROM kv WHERE scope = ? AND key LIKE ? ESCAPE '\\'`, [SCOPE, `${escapeLike(name)}#%`]);
    for (let i = 0; i < chunks; i++) {
      adapter.run(upsert, [SCOPE, `${name}#${i}`, text.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS)]);
    }
    adapter.run(upsert, [SCOPE, `${name}#meta`, JSON.stringify(meta)]);
  });
  return meta;
}

export function deleteBlob(name) {
  assertName(name);
  db().run(`DELETE FROM kv WHERE scope = ? AND key LIKE ? ESCAPE '\\'`, [SCOPE, `${escapeLike(name)}#%`]);
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
