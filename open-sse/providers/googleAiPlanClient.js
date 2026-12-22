// Google OAuth client used by the "Google AI plan" provider.
//
// The values are deployment configuration, not source code: they come from the
// GOOGLE_AI_PLAN_CLIENT_ID / GOOGLE_AI_PLAN_CLIENT_SECRET secrets and are read
// on every call, because a Worker only receives its environment with a request.
const RUNTIME_KEY = "__JB_ROUTER_RUNTIME__";

export const GOOGLE_AI_PLAN_CLIENT_ENV = Object.freeze({
  clientId: "GOOGLE_AI_PLAN_CLIENT_ID",
  clientSecret: "GOOGLE_AI_PLAN_CLIENT_SECRET",
});

function readEnv(name) {
  const fromRuntime = globalThis[RUNTIME_KEY]?.env?.[name];
  if (typeof fromRuntime === "string" && fromRuntime.trim()) return fromRuntime.trim();
  const fromProcess = globalThis.process?.env?.[name];
  if (typeof fromProcess === "string" && fromProcess.trim()) return fromProcess.trim();
  return "";
}

export class GoogleAiPlanNotConfiguredError extends Error {
  constructor() {
    super(
      "Google AI plan sign-in is not configured on this deployment. "
      + `Set the ${GOOGLE_AI_PLAN_CLIENT_ENV.clientId} and ${GOOGLE_AI_PLAN_CLIENT_ENV.clientSecret} secrets, then try again.`,
    );
    this.name = "GoogleAiPlanNotConfiguredError";
    this.code = "provider_not_configured";
    this.status = 501;
  }
}

export function isGoogleAiPlanConfigured() {
  return !!readEnv(GOOGLE_AI_PLAN_CLIENT_ENV.clientId) && !!readEnv(GOOGLE_AI_PLAN_CLIENT_ENV.clientSecret);
}

/** @returns {{ clientId: string, clientSecret: string }} — throws when either value is missing. */
export function getGoogleAiPlanClient() {
  const clientId = readEnv(GOOGLE_AI_PLAN_CLIENT_ENV.clientId);
  const clientSecret = readEnv(GOOGLE_AI_PLAN_CLIENT_ENV.clientSecret);
  if (!clientId || !clientSecret) throw new GoogleAiPlanNotConfiguredError();
  return { clientId, clientSecret };
}
