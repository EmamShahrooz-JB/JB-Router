import { NextResponse } from "next/server";

/**
 * Uniform response for desktop-only capabilities that cannot exist on
 * Cloudflare Workers. The dashboard never links to these endpoints; they stay
 * routable so API clients written for the desktop edition get a precise,
 * machine-readable answer instead of a 404.
 */
export function unsupportedOnWorkers(feature, alternative = null) {
  return NextResponse.json(
    {
      error: `${feature} is not available on Cloudflare Workers.`,
      code: "UNSUPPORTED_ON_WORKERS",
      ...(alternative ? { alternative } : {}),
    },
    { status: 501 },
  );
}
