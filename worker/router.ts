/**
 * Minimal file-system-route compatible router.
 *
 * Route modules keep the familiar "route handler" contract:
 *   export async function GET(request, { params }) { ... }
 * `params` is a Promise (awaitable) and also exposes the values synchronously.
 */

export type RouteHandler = (
  request: Request,
  context: { params: Promise<Record<string, string | string[]>> },
) => Response | Promise<Response>;

export type RouteModule = Partial<
  Record<"GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS" | "HEAD", RouteHandler>
>;

export interface RouteEntry {
  pattern: string;
  load: () => Promise<RouteModule>;
}

type Segment =
  | { kind: "static"; value: string }
  | { kind: "param"; name: string }
  | { kind: "catchAll"; name: string };

interface CompiledRoute {
  entry: RouteEntry;
  segments: Segment[];
  hasCatchAll: boolean;
}

export interface RouteMatch {
  entry: RouteEntry;
  params: Record<string, string | string[]>;
}

function compile(entry: RouteEntry): CompiledRoute {
  const segments = entry.pattern
    .split("/")
    .filter(Boolean)
    .map<Segment>((part) => {
      if (part.startsWith("[...") && part.endsWith("]")) return { kind: "catchAll", name: part.slice(4, -1) };
      if (part.startsWith("[") && part.endsWith("]")) return { kind: "param", name: part.slice(1, -1) };
      return { kind: "static", value: part };
    });
  return { entry, segments, hasCatchAll: segments.some((s) => s.kind === "catchAll") };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export class Router {
  private readonly compiled: CompiledRoute[];
  /** Fast path: fully static patterns resolve with a single Map lookup. */
  private readonly staticIndex = new Map<string, CompiledRoute>();

  constructor(entries: RouteEntry[]) {
    this.compiled = entries.map(compile);
    for (const route of this.compiled) {
      if (route.segments.every((s) => s.kind === "static")) {
        this.staticIndex.set("/" + route.segments.map((s) => (s as { value: string }).value).join("/"), route);
      }
    }
  }

  match(pathname: string): RouteMatch | null {
    const normalized = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
    const direct = this.staticIndex.get(normalized);
    if (direct) return { entry: direct.entry, params: {} };

    const parts = normalized.split("/").filter(Boolean);
    for (const route of this.compiled) {
      if (!route.hasCatchAll && route.segments.length !== parts.length) continue;
      const params: Record<string, string | string[]> = {};
      let ok = true;
      for (let i = 0; i < route.segments.length; i++) {
        const seg = route.segments[i]!;
        if (seg.kind === "catchAll") {
          const rest = parts.slice(i);
          if (rest.length === 0) ok = false;
          else params[seg.name] = rest.map(safeDecode);
          break;
        }
        const part = parts[i];
        if (part === undefined) {
          ok = false;
          break;
        }
        if (seg.kind === "static") {
          if (seg.value !== part) {
            ok = false;
            break;
          }
        } else {
          params[seg.name] = safeDecode(part);
        }
      }
      if (ok) return { entry: route.entry, params };
    }
    return null;
  }
}

/** Awaitable params object that also exposes values synchronously. */
export function makeParams(params: Record<string, string | string[]>): Promise<Record<string, string | string[]>> {
  const promise = Promise.resolve(params);
  return Object.assign(promise, params);
}
