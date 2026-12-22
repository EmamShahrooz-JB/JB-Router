import { unsupportedOnWorkers } from "@/lib/platform/unsupported.js";

const FEATURE = "Browser-driven web login (needs a local headless browser)";
const ALTERNATIVE = "Add the provider with a cookie/token copied from your own browser session.";

export async function GET() {
  return unsupportedOnWorkers(FEATURE, ALTERNATIVE);
}

export async function POST() {
  return unsupportedOnWorkers(FEATURE, ALTERNATIVE);
}

export async function DELETE() {
  return unsupportedOnWorkers(FEATURE, ALTERNATIVE);
}
