// Optional native dependencies (playwright-core, wreq-js) — Cloudflare Workers edition.
//
// The desktop engine installs these with npm at runtime. A Worker has no
// process, no npm and no native addons, so loading always fails with a clear,
// typed error. Callers that treat the dependency as optional (Claude/OpenCode
// TLS impersonation) fall back to the platform TLS stack; providers that cannot
// work without it are flagged in open-sse/config/platformSupport.js.

export class RuntimeDependencyUnavailableError extends Error {
  constructor(pkg) {
    super(`${pkg} cannot be loaded on Cloudflare Workers (native Node.js dependency)`);
    this.name = "RuntimeDependencyUnavailableError";
    this.code = "UNSUPPORTED_ON_WORKERS";
    this.pkg = pkg;
  }
}

export function loadRuntimeDep(pkg) {
  return Promise.reject(new RuntimeDependencyUnavailableError(pkg));
}

export function isRuntimeDepAvailable() {
  return false;
}
