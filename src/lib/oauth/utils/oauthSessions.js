/**
 * OAuth session registry (Cloudflare Workers edition).
 *
 * The desktop edition of the upstream project listens on fixed loopback ports
 * (e.g. localhost:1455) to capture provider callbacks. A Worker cannot bind a
 * port on the user's machine, so on this platform:
 *
 *   • start*Proxy()  → reports "unavailable"; the dashboard switches to its
 *     built-in manual mode (the user pastes the callback URL / code).
 *   • register/get/clear*Session() → keep the PKCE material server-side in the
 *     Durable Object SQLite `kv` table (TTL 10 min) so a flow survives the
 *     object being evicted from memory between "authorize" and "exchange".
 *
 * Secrets held here (code verifiers, private keys) never leave the server and
 * are never logged.
 */
import { getAdapterSync } from "@/lib/db/driver.js";

const SCOPE = "oauthSession";
const SESSION_TTL_MS = 10 * 60 * 1000;
const UNAVAILABLE = Object.freeze({
  success: false,
  reason: "Loopback callback listeners are not available on Cloudflare Workers — paste the callback URL manually.",
});

function db() {
  return getAdapterSync();
}

function storageKey(provider, state) {
  return `${provider}:${state}`;
}

function prune() {
  try {
    const cutoff = Date.now() - SESSION_TTL_MS;
    const rows = db().all(`SELECT key, value FROM kv WHERE scope = ?`, [SCOPE]);
    for (const row of rows) {
      let createdAt = 0;
      try {
        createdAt = JSON.parse(row.value)?.createdAt || 0;
      } catch {
        /* corrupted row → drop */
      }
      if (createdAt < cutoff) db().run(`DELETE FROM kv WHERE scope = ? AND key = ?`, [SCOPE, row.key]);
    }
  } catch {
    /* best effort */
  }
}

function put(provider, state, data) {
  prune();
  const record = { ...data, status: "pending", createdAt: Date.now() };
  db().run(
    `INSERT INTO kv(scope, key, value) VALUES(?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
    [SCOPE, storageKey(provider, state), JSON.stringify(record)],
  );
  return true;
}

function read(provider, state) {
  if (!state) return null;
  const row = db().get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, storageKey(provider, state)]);
  if (!row) return null;
  try {
    const record = JSON.parse(row.value);
    if (Date.now() - (record.createdAt || 0) > SESSION_TTL_MS) {
      remove(provider, state);
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

function remove(provider, state) {
  if (!state) return;
  db().run(`DELETE FROM kv WHERE scope = ? AND key = ?`, [SCOPE, storageKey(provider, state)]);
}

/** Builds the register/get/clear/start/stop API for one provider. */
function createSessionApi(provider, { required = ["state"], pick = (input) => input, manualCallbackUrl = "" } = {}) {
  return {
    register(input = {}) {
      if (required.some((field) => !input[field])) return false;
      const { state, ...rest } = pick(input);
      return put(provider, input.state, rest);
    },
    status(state) {
      return read(provider, state);
    },
    clear(state) {
      remove(provider, state);
    },
    async start() {
      // `manualCallbackUrl` is a loopback address nothing listens on. The
      // provider redirects the browser there, the page fails to load, and the
      // user copies the address (which carries the code) into the dialog.
      return manualCallbackUrl ? { ...UNAVAILABLE, manual: true, callbackUrl: manualCallbackUrl } : UNAVAILABLE;
    },
    stop() {},
  };
}

const codex = createSessionApi("codex", { required: ["state", "codeVerifier", "redirectUri"] });
const xai = createSessionApi("xai", { required: ["state", "codeVerifier", "redirectUri"] });
const trae = createSessionApi("trae", { manualCallbackUrl: "http://127.0.0.1:53682/callback" });
const windsurf = createSessionApi("windsurf", { manualCallbackUrl: "http://127.0.0.1:53683/windsurf-auth-callback" });
const zed = createSessionApi("zed", { required: ["state", "codeVerifier"], manualCallbackUrl: "http://127.0.0.1:58443/" });
const xiaomiMimo = createSessionApi("xiaomi-mimo", { required: ["state", "privateKeyDer"] });
const googleAiPlan = createSessionApi("google-ai-plan", {
  required: ["state", "codeVerifier", "redirectUri"],
  manualCallbackUrl: "http://127.0.0.1:53684/oauth2callback",
});
const chatgpt = createSessionApi("chatgpt", { required: ["state", "codeVerifier", "redirectUri", "nonce"] });

export const registerCodexSession = codex.register;
export const getCodexSessionStatus = codex.status;
export const clearCodexSession = codex.clear;
export const startCodexProxy = codex.start;
export const stopCodexProxy = codex.stop;

export const registerXaiSession = xai.register;
export const getXaiSessionStatus = xai.status;
export const clearXaiSession = xai.clear;
export const startXaiProxy = xai.start;
export const stopXaiProxy = xai.stop;

export const registerTraeSession = trae.register;
export const getTraeSessionStatus = trae.status;
export const clearTraeSession = trae.clear;
export const startTraeProxy = trae.start;
export const stopTraeProxy = trae.stop;

export const registerWindsurfSession = windsurf.register;
export const getWindsurfSessionStatus = windsurf.status;
export const clearWindsurfSession = windsurf.clear;
export const startWindsurfProxy = windsurf.start;
export const stopWindsurfProxy = windsurf.stop;

export const registerZedSession = zed.register;
export const getZedSessionStatus = zed.status;
export const clearZedSession = zed.clear;
export const startZedProxy = zed.start;
export const stopZedProxy = zed.stop;

export const registerXiaomiMimoSession = xiaomiMimo.register;
export function getXiaomiMimoSessionStatus(state) {
  const s = xiaomiMimo.status(state);
  if (!s) return null;
  // Never hand the private key back to callers that only need the status.
  return { status: s.status, result: s.result || null, error: s.error || null };
}
/** Server-internal: full session including the private key (for the exchange step). */
export function getXiaomiMimoSessionSecret(state) {
  return xiaomiMimo.status(state);
}
export const clearXiaomiMimoSession = xiaomiMimo.clear;
export const startXiaomiMimoProxy = xiaomiMimo.start;
export const stopXiaomiMimoProxy = xiaomiMimo.stop;

export const registerGoogleAiPlanSession = googleAiPlan.register;
export const getGoogleAiPlanSessionStatus = googleAiPlan.status;
export const clearGoogleAiPlanSession = googleAiPlan.clear;
export const startGoogleAiPlanProxy = googleAiPlan.start;
export const stopGoogleAiPlanProxy = googleAiPlan.stop;

const CHATGPT_CLIENT_ID_RE = /^oaiapp_[A-Za-z0-9_-]+$/;
let chatgptIssuedClientId = "";

export function rememberChatGptClientId(clientId) {
  if (typeof clientId === "string" && CHATGPT_CLIENT_ID_RE.test(clientId)) chatgptIssuedClientId = clientId;
  return chatgptIssuedClientId;
}
export function getChatGptClientId() {
  return chatgptIssuedClientId;
}
export const registerChatGptSession = chatgpt.register;
export const getChatGptSessionStatus = chatgpt.status;
export const clearChatGptSession = chatgpt.clear;
export const startChatGptProxy = chatgpt.start;
export const stopChatGptProxy = chatgpt.stop;
