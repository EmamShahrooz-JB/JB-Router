/**
 * Typed view of the Worker bindings.
 *
 * Secrets (set with `wrangler secret put`) and plain vars share this interface;
 * see docs/ENVIRONMENT.md for the full contract. Values are never logged.
 */
export interface Env {
  /** Static dashboard assets (Workers Static Assets). */
  ASSETS: Fetcher;
  /** RouterCore Durable Object namespace. */
  ROUTER_CORE: DurableObjectNamespace;

  // ── Secrets ────────────────────────────────────────────────────────────
  /** Dashboard password used until one is set in the UI. REQUIRED. */
  INITIAL_PASSWORD?: string;
  /** Optional: Google OAuth client of the "Google AI plan" provider. */
  GOOGLE_AI_PLAN_CLIENT_ID?: string;
  GOOGLE_AI_PLAN_CLIENT_SECRET?: string;
  /** HMAC key for dashboard session JWTs. Auto-generated & persisted if unset. */
  JWT_SECRET?: string;
  /** HMAC key for gateway API key checksums. Auto-generated & persisted if unset. */
  API_KEY_SECRET?: string;
  /** Salt for the stable deployment identifier. Auto-generated if unset. */
  MACHINE_ID_SALT?: string;
  /** Stable identifier of this deployment. Auto-generated if unset. */
  DEPLOYMENT_ID?: string;
  /** Change to a new value to discard the stored dashboard password once. */
  PASSWORD_RESET_NONCE?: string;
  /**
   * Optional: Cloudflare API token with "Workers Scripts: Edit" on this account.
   * Lets the owner install signed releases and roll back from the dashboard.
   */
  CLOUDFLARE_DEPLOY_TOKEN?: string;
  /** Optional: GitHub token, only to lift API rate limits of the update check. */
  GITHUB_TOKEN?: string;

  // ── Vars ───────────────────────────────────────────────────────────────
  /** Public origin override, e.g. https://router.example.com */
  BASE_URL?: string;
  /** "true" lets an admin turn the dashboard login off (only behind Cloudflare Access). */
  ALLOW_DISABLE_LOGIN?: string;
  ENABLE_REQUEST_LOGS?: string;
  OBSERVABILITY_ENABLED?: string;
  USAGE_RETENTION_DAYS?: string;
  REQUEST_DETAILS_RETENTION_DAYS?: string;
  /** owner/repo used by the update check ("off" disables it). */
  UPDATE_CHECK_REPO?: string;
  /** Account that owns this Worker (needed for one-click updates). Not a secret. */
  CLOUDFLARE_ACCOUNT_ID?: string;
  /** Name of this Worker when it is not the default "jb-router". */
  CLOUDFLARE_SCRIPT_NAME?: string;
  /** Version metadata binding: tells the code which Cloudflare version it is. */
  CF_VERSION?: { id: string; tag: string; timestamp: string };
  /** "true" forces the Secure cookie attribute even when the origin looks like http. */
  AUTH_COOKIE_SECURE?: string;
  /** "off" disables the daily models.dev catalog sync. */
  MODEL_CATALOG_SYNC?: string;
  /** DEV/TEST ONLY: "true" lets providers point at localhost/private addresses. */
  ALLOW_PRIVATE_UPSTREAMS?: string;

  [key: string]: unknown;
}

/** Single RouterCore instance: one writer for all state, like one server process. */
export const CORE_INSTANCE_NAME = "primary";

/** Internal headers stamped by the edge Worker; always stripped from client input. */
export const INTERNAL_HEADER_PREFIX = "x-jb-";
export const HEADER_CLIENT_IP = "x-jb-client-ip";
export const HEADER_COLO = "x-jb-colo";
export const HEADER_COUNTRY = "x-jb-country";
export const HEADER_ORIGINAL_PATH = "x-jb-original-path";
