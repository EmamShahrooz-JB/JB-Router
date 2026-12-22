import { unsupportedOnWorkers } from "@/lib/platform/unsupported.js";

const FEATURE = "The Xiaomi account web-login relay";
const ALTERNATIVE = "Connect Xiaomi MiMo with an API key (Providers → Xiaomi MiMo → API key).";

export async function POST() {
  return unsupportedOnWorkers(FEATURE, ALTERNATIVE);
}
