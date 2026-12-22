/**
 * `undici` shim. workerd ships a native fetch; the pieces of undici used by the
 * engine are (a) fetch itself and (b) dispatcher/agent classes for outbound
 * HTTP/SOCKS proxies. Sockets-level proxy agents do not exist on Workers, so
 * agent constructors throw a descriptive error (the proxy-pool "relay" mode,
 * which is plain HTTPS, keeps working — see docs/LIMITATIONS.md).
 */
import { UnsupportedOnWorkersError } from "./unsupported";

// Always the platform fetch — never the engine's patched global (no recursion).
function platformFetch(): typeof globalThis.fetch {
  return (globalThis as any).__JB_ROUTER_NATIVE_FETCH__ ?? globalThis.fetch;
}

export const fetch: typeof globalThis.fetch = (input, init) => {
  // `dispatcher` is an undici-only option; drop it for the native fetch.
  if (init && "dispatcher" in (init as object)) {
    const { dispatcher: _dispatcher, ...rest } = init as RequestInit & { dispatcher?: unknown };
    return platformFetch()(input, rest);
  }
  return platformFetch()(input, init);
};

class UnsupportedDispatcher {
  constructor() {
    throw new UnsupportedOnWorkersError("Custom outbound dispatchers (HTTP/SOCKS proxy agents)");
  }
}

export class Agent extends UnsupportedDispatcher {}
export class ProxyAgent extends UnsupportedDispatcher {}
export class EnvHttpProxyAgent extends UnsupportedDispatcher {}
export class Pool extends UnsupportedDispatcher {}
export class Client extends UnsupportedDispatcher {}

export function setGlobalDispatcher(): void {}
export function getGlobalDispatcher(): undefined {
  return undefined;
}

export const Headers = globalThis.Headers;
export const Request = globalThis.Request;
export const Response = globalThis.Response;
export const FormData = globalThis.FormData;

export default { fetch, Agent, ProxyAgent, EnvHttpProxyAgent, Pool, Client, setGlobalDispatcher, getGlobalDispatcher, Headers, Request, Response, FormData };
