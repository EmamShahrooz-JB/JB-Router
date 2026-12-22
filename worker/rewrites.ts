/**
 * Gateway path rewrites (public path → internal /api path).
 * Mirrors the rewrite table of the original project so every client that
 * worked against it keeps working unchanged.
 */
const EXACT: Record<string, string> = {
  "/v1": "/api/v1",
  "/v1/v1": "/api/v1",
  "/v1beta": "/api/v1beta",
  "/responses": "/api/v1/responses",
  "/systemone": "/api/v1/systemone",
};

const PREFIX: [prefix: string, target: string | ((rest: string) => string)][] = [
  ["/v1/v1/", (rest) => `/api/v1/${rest}`],
  ["/codex/", () => "/api/v1/responses"],
  ["/v1beta/", (rest) => `/api/v1beta/${rest}`],
  ["/v1/", (rest) => `/api/v1/${rest}`],
];

export function rewriteGatewayPath(pathname: string): string {
  const exact = EXACT[pathname];
  if (exact) return exact;
  for (const [prefix, target] of PREFIX) {
    if (pathname.startsWith(prefix)) {
      const rest = pathname.slice(prefix.length);
      return typeof target === "string" ? target : target(rest);
    }
  }
  return pathname;
}
