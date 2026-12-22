// There is no file system on Cloudflare Workers: all state lives in the
// Durable Object SQLite database. These constants only exist so diagnostic
// output can name the storage location.
export const DB_DIR = "durable-object://RouterCore";
export const DATA_FILE = `${DB_DIR}/sqlite`;
export const BACKUPS_DIR = null;
export const LEGACY_FILES = Object.freeze({});
export function ensureDirs() {}
