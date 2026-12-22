/**
 * One-time platform boot, executed inside RouterCore before the first request.
 * Keep it fast: it runs under blockConcurrencyWhile().
 */
import { getAdapter } from "@/lib/db/driver.js";
import { bootstrapSecrets } from "./secrets.js";
import { initConsoleLogCapture } from "@/lib/consoleLogBuffer";
import { getEnv } from "./runtime.js";

let booted = false;

export async function bootPlatformServices() {
  if (booted) return;
  await getAdapter(); // opens SQLite + applies migrations
  bootstrapSecrets();
  initConsoleLogCapture();

  // Engine data sources that used to read files now read the database.
  try {
    const { installCatalogSource } = await import("open-sse/providers/catalogOverride.js");
    await installCatalogSource();
  } catch (e) {
    console.warn("[boot] catalog source unavailable:", e?.message);
  }
  try {
    const { installCustomCapsSource } = await import("open-sse/providers/customCapsOverride.js");
    await installCustomCapsSource();
  } catch (e) {
    console.warn("[boot] custom capabilities source unavailable:", e?.message);
  }
  // Settings that the desktop edition applied from long-lived process state.
  try {
    const { getSettings } = await import("@/lib/db/index.js");
    const { applyOutboundProxyEnv } = await import("@/lib/network/outboundProxy.js");
    applyOutboundProxyEnv(await getSettings());
  } catch (e) {
    console.warn("[boot] outbound proxy settings not applied:", e?.message);
  }
  try {
    const { restoreCatalogSyncState } = await import("@/lib/modelCatalog/sync.js");
    restoreCatalogSyncState();
  } catch {}
  try {
    await applyPasswordReset();
  } catch (e) {
    console.warn("[boot] password reset check failed:", e?.message);
  }
  booted = true;
}

/**
 * Operator-driven dashboard password reset.
 *
 * Whoever controls the Cloudflare account is the root of trust. Setting the
 * PASSWORD_RESET_NONCE variable/secret to a NEW value discards the stored
 * password hash exactly once, so the INITIAL_PASSWORD secret applies again.
 * The applied nonce is remembered, which makes the reset idempotent across
 * restarts. See docs/SECRETS.md → "Resetting the dashboard password".
 */
const RESET_META_KEY = "auth:passwordResetNonce";

async function applyPasswordReset() {
  const nonce = String(getEnv("PASSWORD_RESET_NONCE") ?? "").trim();
  if (!nonce) return;
  const db = await getAdapter();
  const applied = db.get(`SELECT value FROM _meta WHERE key = ?`, [RESET_META_KEY])?.value ?? null;
  if (applied === nonce) return;

  const { getSettings, updateSettings } = await import("@/lib/db/index.js");
  const settings = await getSettings();
  if (settings.password) await updateSettings({ password: null });
  // Stale lockouts must not block the operator who just reset the password.
  db.run(`DELETE FROM kv WHERE scope = ?`, ["loginLimiter"]);
  db.run(`INSERT INTO _meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [RESET_META_KEY, nonce]);
  console.log("[boot] dashboard password reset applied (PASSWORD_RESET_NONCE changed)");
}
