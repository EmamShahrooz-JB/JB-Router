/**
 * Runtime shim for the subset of `next/server` used by the API route modules.
 * Built on Web-standard Request/Response so it runs natively on workerd.
 */

export interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none" | boolean;
  path?: string;
  domain?: string;
  maxAge?: number;
  expires?: Date | number | string;
  priority?: "low" | "medium" | "high";
}

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? "/"}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  if (typeof options.maxAge === "number") parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.expires !== undefined) parts.push(`Expires=${new Date(options.expires).toUTCString()}`);
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.sameSite) {
    const v = options.sameSite === true ? "Strict" : String(options.sameSite);
    parts.push(`SameSite=${v.charAt(0).toUpperCase()}${v.slice(1).toLowerCase()}`);
  }
  if (options.priority) parts.push(`Priority=${options.priority}`);
  return parts.join("; ");
}

export function parseCookieHeader(header: string | null | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!header) return map;
  for (const pair of header.split(";")) {
    const idx = pair.indexOf("=");
    if (idx < 0) continue;
    const key = pair.slice(0, idx).trim();
    if (!key || map.has(key)) continue;
    const raw = pair.slice(idx + 1).trim();
    let value = raw;
    try {
      value = decodeURIComponent(raw);
    } catch {
      /* keep raw */
    }
    map.set(key, value);
  }
  return map;
}

/** Read-only request cookie jar (API-compatible with NextRequest.cookies). */
export class RequestCookies {
  private readonly map: Map<string, string>;
  constructor(header: string | null | undefined) {
    this.map = parseCookieHeader(header);
  }
  get(name: string): { name: string; value: string } | undefined {
    const value = this.map.get(name);
    return value === undefined ? undefined : { name, value };
  }
  getAll(): { name: string; value: string }[] {
    return [...this.map.entries()].map(([name, value]) => ({ name, value }));
  }
  has(name: string): boolean {
    return this.map.has(name);
  }
}

/** Mutable response cookie jar that writes Set-Cookie headers. */
export class ResponseCookies {
  constructor(private readonly headers: Headers) {}
  set(nameOrOptions: string | ({ name: string; value: string } & CookieOptions), value?: string, options?: CookieOptions): this {
    if (typeof nameOrOptions === "object") {
      const { name, value: v, ...rest } = nameOrOptions;
      this.headers.append("Set-Cookie", serializeCookie(name, v, rest));
    } else {
      this.headers.append("Set-Cookie", serializeCookie(nameOrOptions, value ?? "", options));
    }
    return this;
  }
  delete(name: string, options: CookieOptions = {}): this {
    this.headers.append("Set-Cookie", serializeCookie(name, "", { ...options, maxAge: 0, expires: 0 }));
    return this;
  }
}

const NEXT_MARKER = "x-jb-middleware-next";

export class NextResponse extends Response {
  private _cookies?: ResponseCookies;

  get cookies(): ResponseCookies {
    if (!this._cookies) this._cookies = new ResponseCookies(this.headers);
    return this._cookies;
  }

  static override json(data: unknown, init: ResponseInit = {}): NextResponse {
    const headers = new Headers(init.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return new NextResponse(JSON.stringify(data), { ...init, headers });
  }

  static override redirect(url: string | URL, init: number | ResponseInit = 307): NextResponse {
    const status = typeof init === "number" ? init : (init.status ?? 307);
    const headers = new Headers(typeof init === "object" ? init.headers : undefined);
    headers.set("Location", String(url));
    return new NextResponse(null, { status, headers });
  }

  /** Middleware pass-through marker. */
  static next(): NextResponse {
    return new NextResponse(null, { status: 200, headers: { [NEXT_MARKER]: "1" } });
  }
}

export function isPassThrough(response: Response): boolean {
  return response.headers.get(NEXT_MARKER) === "1";
}

/**
 * Adds the NextRequest conveniences (`nextUrl`, `cookies`) to a standard Request
 * without copying it (the body stream stays untouched).
 */
export function decorateRequest<T extends Request>(request: T): T & { nextUrl: URL; cookies: RequestCookies } {
  const target = request as T & { nextUrl?: URL; cookies?: RequestCookies };
  if (!target.nextUrl) {
    let nextUrl: URL | undefined;
    let cookies: RequestCookies | undefined;
    Object.defineProperties(target, {
      nextUrl: {
        configurable: true,
        get: () => (nextUrl ??= new URL(request.url)),
      },
      cookies: {
        configurable: true,
        get: () => (cookies ??= new RequestCookies(request.headers.get("cookie"))),
      },
    });
  }
  return target as T & { nextUrl: URL; cookies: RequestCookies };
}

export class NextRequest extends Request {}
