/**
 * Runtime shim for `next/headers` (cookies(), headers()) backed by
 * AsyncLocalStorage so each in-flight request sees its own state even though
 * many requests interleave inside the same Durable Object.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { parseCookieHeader, serializeCookie, type CookieOptions } from "./next-server";

export interface RequestScope {
  request: Request;
  /** Set-Cookie values queued by cookies().set()/delete() during the handler. */
  setCookies: string[];
  cookieMap?: Map<string, string>;
}

export const requestScope = new AsyncLocalStorage<RequestScope>();

function scope(): RequestScope {
  const s = requestScope.getStore();
  if (!s) throw new Error("cookies()/headers() called outside of a request scope");
  return s;
}

function cookieMap(s: RequestScope): Map<string, string> {
  return (s.cookieMap ??= parseCookieHeader(s.request.headers.get("cookie")));
}

export async function cookies() {
  const s = scope();
  const map = cookieMap(s);
  return {
    get(name: string) {
      const value = map.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll() {
      return [...map.entries()].map(([name, value]) => ({ name, value }));
    },
    has(name: string) {
      return map.has(name);
    },
    set(nameOrOptions: string | ({ name: string; value: string } & CookieOptions), value?: string, options?: CookieOptions) {
      if (typeof nameOrOptions === "object") {
        const { name, value: v, ...rest } = nameOrOptions;
        map.set(name, v);
        s.setCookies.push(serializeCookie(name, v, rest));
      } else {
        map.set(nameOrOptions, value ?? "");
        s.setCookies.push(serializeCookie(nameOrOptions, value ?? "", options));
      }
    },
    delete(name: string) {
      map.delete(name);
      s.setCookies.push(serializeCookie(name, "", { maxAge: 0, expires: 0 }));
    },
  };
}

export async function headers(): Promise<Headers> {
  return scope().request.headers;
}
