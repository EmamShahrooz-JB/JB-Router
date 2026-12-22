// Cloudflare Workers have no persistent file system. Code that used to place
// files under the data directory now stores them in the SQLite `kv` table
// (see src/lib/platform/blobStore.js). The constant stays for display purposes.
export const DATA_DIR = "durable-object://RouterCore";
export function getDataDir() {
  return DATA_DIR;
}
