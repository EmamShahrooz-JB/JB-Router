import { unsupportedOnWorkers } from "@/lib/platform/unsupported.js";

const FEATURE = "Importing Xiaomi MiMo credentials from a local installation";
const ALTERNATIVE = "Sign in with the provider's OAuth / device-code flow, or paste the token in the provider's connection dialog.";

export async function GET() {
  return unsupportedOnWorkers(FEATURE, ALTERNATIVE);
}
