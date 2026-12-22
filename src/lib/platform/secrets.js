/**
 * Server-side secret resolution.
 *
 * Order of precedence for every secret:
 *   1. Cloudflare secret / environment variable (recommended: `wrangler secret put`)
 *   2. A random value generated on first boot and persisted in the private
 *      Durable Object database (`_meta` table, never exported, never returned
 *      by any API).
 *
 * Values are cached in memory after boot so hot paths stay synchronous.
 * NEVER log, echo or serialise anything returned by this module.
 */
import { getEnv } from "./runtime.js";
import { getAdapterSync } from "@/lib/db/driver.js";

const cache = new Map();

/** Secrets that may be auto-generated when not provided by the operator. */
export const MANAGED_SECRETS = Object.freeze({
  JWT_SECRET: { bytes: 48, purpose: "Signs dashboard session tokens (HS256)" },
  API_KEY_SECRET: { bytes: 32, purpose: "HMAC key for gateway API-key checksums" },
  MACHINE_ID_SALT: { bytes: 16, purpose: "Salt of the stable deployment identifier" },
  DEPLOYMENT_ID: { bytes: 16, purpose: "Random identity of this deployment (replaces the hardware machine id)" },
});

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

function metaKey(name) {
  return `secret:${name}`;
}

function loadOrCreate(name) {
  const spec = MANAGED_SECRETS[name];
  if (!spec) throw new Error(`[secrets] unknown managed secret: ${name}`);

  const fromEnv = getEnv(name);
  if (fromEnv) return { value: fromEnv, source: "env" };

  const db = getAdapterSync();
  const row = db.get(`SELECT value FROM _meta WHERE key = ?`, [metaKey(name)]);
  if (row?.value) return { value: row.value, source: "generated" };

  const value = randomHex(spec.bytes);
  db.run(`INSERT INTO _meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO NOTHING`, [metaKey(name), value]);
  // Re-read: guarantees every caller converges on the stored value.
  const stored = db.get(`SELECT value FROM _meta WHERE key = ?`, [metaKey(name)]);
  return { value: stored?.value || value, source: "generated" };
}

/** Resolve every managed secret once. Called during boot (DB must be ready). */
export function bootstrapSecrets() {
  for (const name of Object.keys(MANAGED_SECRETS)) {
    cache.set(name, loadOrCreate(name));
  }
}

/** @returns {string} the secret value (server-side use only) */
export function getSecret(name) {
  let entry = cache.get(name);
  if (!entry) {
    entry = loadOrCreate(name);
    cache.set(name, entry);
  }
  return entry.value;
}

/** Non-sensitive status for the diagnostics page: where each secret comes from. */
export function describeSecrets() {
  const managed = Object.keys(MANAGED_SECRETS).map((name) => ({
    name,
    purpose: MANAGED_SECRETS[name].purpose,
    source: cache.get(name)?.source || (getEnv(name) ? "env" : "generated"),
  }));
  return [
    {
      name: "INITIAL_PASSWORD",
      purpose: "Dashboard password until one is set in the UI",
      source: getEnv("INITIAL_PASSWORD") ? "env" : "missing",
      required: true,
    },
    ...managed.filter((s) => s.name !== "DEPLOYMENT_ID"),
    ...["GOOGLE_AI_PLAN_CLIENT_ID", "GOOGLE_AI_PLAN_CLIENT_SECRET"].map((name) => ({
      name,
      purpose: "Google client for the Google AI plan provider (optional)",
      source: getEnv(name) ? "env" : "not set",
      required: false,
    })),
  ];
}

/** Constant-time string comparison (prevents timing side channels). */
export function timingSafeEqualString(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  // Compare against a same-length buffer to avoid leaking the length early.
  const len = Math.max(ab.length, bb.length, 1);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

/** Test hook. */
export function __resetSecretsForTests() {
  cache.clear();
}
