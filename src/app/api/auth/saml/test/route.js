import { unsupportedOnWorkers } from "@/lib/platform/unsupported.js";

const FEATURE = "SAML single sign-on";
const ALTERNATIVE = "Use OIDC single sign-on (Profile → Authentication) or put the dashboard behind Cloudflare Access.";

export async function POST() {
  return unsupportedOnWorkers(FEATURE, ALTERNATIVE);
}
