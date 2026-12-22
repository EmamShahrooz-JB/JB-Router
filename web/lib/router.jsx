/**
 * Minimal client-side router for the JB-Router dashboard (History API).
 *
 * The dashboard only needs: static + dynamic segments, lazy pages, redirects,
 * query-string access and programmatic navigation. A purpose-built ~200-line
 * router keeps the bundle small and lets the `next/*` compatibility shims
 * (web/shims) map 1:1 onto it.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, startTransition } from "react";

const listeners = new Set();
let navigationId = 0;

function notify() {
  navigationId += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", notify);
}

function getSnapshot() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}#${navigationId}`;
}

function isExternal(href) {
  return /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(href) || /^(mailto|tel|data|blob):/i.test(href);
}

export function navigate(href, { replace = false, scroll = true } = {}) {
  const target = String(href);
  if (isExternal(target)) {
    window.location.assign(target);
    return;
  }
  const url = new URL(target, window.location.href);
  const same = url.pathname === window.location.pathname && url.search === window.location.search && url.hash === window.location.hash;
  if (!same || replace) {
    window.history[replace ? "replaceState" : "pushState"]({}, "", url.pathname + url.search + url.hash);
  }
  startTransition(notify);
  if (scroll && !url.hash) {
    // The dashboard scrolls inside its own region; reset both.
    requestAnimationFrame(() => {
      document.querySelector(".lg-scroll-region")?.scrollTo({ top: 0 });
      window.scrollTo({ top: 0 });
    });
  }
}

export const routerApi = Object.freeze({
  push: (href, options) => navigate(href, options),
  replace: (href, options) => navigate(href, { ...options, replace: true }),
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  refresh: () => startTransition(notify),
  prefetch: () => {},
});

export function useLocation() {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash };
}

const ParamsContext = createContext({});
export function useRouteParams() {
  return useContext(ParamsContext);
}

/** Compile "/dashboard/providers/:id" into a matcher. */
function compile(pattern) {
  const names = [];
  const source = pattern
    .split("/")
    .map((segment) => {
      if (segment.startsWith(":")) {
        names.push(segment.slice(1));
        return "([^/]+)";
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  const regex = new RegExp(`^${source}/?$`);
  return (pathname) => {
    const match = regex.exec(pathname);
    if (!match) return null;
    const params = {};
    names.forEach((name, index) => {
      try {
        params[name] = decodeURIComponent(match[index + 1]);
      } catch {
        params[name] = match[index + 1];
      }
    });
    return params;
  };
}

export function createRoutes(definitions) {
  return definitions
    .map((definition) => ({ ...definition, match: compile(definition.path), dynamic: definition.path.includes(":") }))
    // Static routes win over dynamic ones ("/providers/new" before "/providers/:id").
    .sort((a, b) => Number(a.dynamic) - Number(b.dynamic));
}

export function matchRoute(routes, pathname) {
  for (const route of routes) {
    const params = route.match(pathname);
    if (params) return { route, params };
  }
  return null;
}

export function Redirect({ to }) {
  useEffect(() => {
    navigate(to, { replace: true });
  }, [to]);
  return null;
}

/**
 * Renders the matched route. `renderPage` receives the element so the caller
 * decides the layout (auth shell, dashboard shell…) and transition wrapper.
 */
export function RouterView({ routes, notFound, children }) {
  const { pathname } = useLocation();
  const matched = useMemo(() => matchRoute(routes, pathname), [routes, pathname]);
  const params = matched?.params ?? EMPTY;
  // Keep the params object identity stable while the values are unchanged.
  const stable = useRef(params);
  if (JSON.stringify(stable.current) !== JSON.stringify(params)) stable.current = params;
  return (
    <ParamsContext.Provider value={stable.current}>
      {children({ route: matched?.route ?? null, params: stable.current, pathname, notFound })}
    </ParamsContext.Provider>
  );
}

const EMPTY = Object.freeze({});

/** Thrown by notFound() (next/navigation shim) and caught by the app shell. */
export class NotFoundSignal extends Error {
  constructor() {
    super("NOT_FOUND");
    this.name = "NotFoundSignal";
  }
}

export function useNavigationState() {
  const [pending, setPending] = useState(false);
  return { pending, setPending };
}
