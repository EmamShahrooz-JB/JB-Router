/**
 * Placeholder for Node-only packages that cannot run on Cloudflare Workers.
 *
 * Importing succeeds (so shared modules still load) but any attempt to USE the
 * package throws a descriptive error that the calling provider surfaces as a
 * normal upstream failure. Nothing here silently pretends to work.
 */
export class UnsupportedOnWorkersError extends Error {
  readonly code = "UNSUPPORTED_ON_WORKERS";
  constructor(feature: string) {
    super(`${feature} is not available on Cloudflare Workers`);
    this.name = "UnsupportedOnWorkersError";
  }
}

export function unsupported(feature: string): never {
  throw new UnsupportedOnWorkersError(feature);
}

/** A callable/constructible stand-in that throws when invoked. */
export function unsupportedCallable(feature: string): any {
  const fn = function () {
    unsupported(feature);
  };
  return new Proxy(fn, {
    apply: () => unsupported(feature),
    construct: () => unsupported(feature),
    get: (_t, prop) => {
      if (prop === "then") return undefined; // not a thenable
      if (prop === Symbol.toPrimitive) return () => `[unsupported: ${feature}]`;
      return unsupportedCallable(`${feature}.${String(prop)}`);
    },
  });
}
