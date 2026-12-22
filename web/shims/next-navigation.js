// `next/navigation` compatibility layer on top of web/lib/router.jsx.
import { useMemo } from "react";
import { navigate, routerApi, useLocation, useRouteParams, NotFoundSignal } from "../lib/router.jsx";

export function useRouter() {
  return routerApi;
}

export function usePathname() {
  return useLocation().pathname;
}

export function useSearchParams() {
  const { search } = useLocation();
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function useParams() {
  return useRouteParams();
}

export function redirect(href) {
  navigate(href, { replace: true });
}

export function notFound() {
  throw new NotFoundSignal();
}

export function useSelectedLayoutSegment() {
  const { pathname } = useLocation();
  return pathname.split("/").filter(Boolean)[1] ?? null;
}
