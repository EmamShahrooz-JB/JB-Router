import { Component, Suspense, lazy, useEffect, useState } from "react";
import { ThemeProvider } from "@/shared/components/ThemeProvider";
import { RuntimeI18nProvider } from "@/i18n/RuntimeI18nProvider";
import DashboardLayout from "@/shared/components/layouts/DashboardLayout";
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { RouterView, Redirect, NotFoundSignal, navigate } from "./lib/router.jsx";
import { fetchAuthStatus } from "./lib/session.js";
import { routes } from "./routes.jsx";
import NotFoundPage from "./pages/NotFoundPage.jsx";
import { PageSkeleton, BrandLoader } from "./components/Loaders.jsx";
import RouteProgress from "./components/RouteProgress.jsx";

const UpdatePrompt = lazy(() => import("./components/updates/UpdatePrompt.jsx"));

/** Catches render errors (and notFound() signals) so one page can't blank the app. */
class PageBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidUpdate(prev) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  componentDidCatch(error) {
    if (!(error instanceof NotFoundSignal)) console.error("[ui] page crashed:", error);
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error instanceof NotFoundSignal) return <NotFoundPage />;
    const chunkError = /dynamically imported module|Importing a module script failed|Failed to fetch/i.test(String(error?.message));
    return (
      <div role="alert" className="flex min-h-[50vh] flex-col items-center justify-center gap-4 text-center jb-page-enter">
        <div className="flex size-14 items-center justify-center rounded-[18px] bg-red-500/10 text-red-500">
          <span className="material-symbols-outlined text-[28px]">error</span>
        </div>
        <div>
          <h1 className="text-lg font-semibold text-text-main">{chunkError ? "A new version is available" : "This page hit an error"}</h1>
          <p className="mt-1 max-w-md text-sm text-text-muted">
            {chunkError
              ? "The dashboard was updated while this tab was open. Reload to get the current version."
              : "The rest of the dashboard keeps working. You can retry, or reload the page."}
          </p>
        </div>
        <div className="flex gap-2">
          {!chunkError && (
            <button type="button" onClick={() => this.setState({ error: null })} className="jb-press rounded-full border border-border px-4 py-2 text-sm font-medium text-text-main hover:bg-surface-2">
              Try again
            </button>
          )}
          <button type="button" onClick={() => window.location.reload()} className="jb-press rounded-full bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90">
            Reload
          </button>
        </div>
      </div>
    );
  }
}

/**
 * Dashboard access gate. The API enforces access on every request; this only
 * decides whether to show the dashboard shell or send the user to /login.
 */
function AuthGate({ children }) {
  const [state, setState] = useState({ status: "checking", error: null });

  useEffect(() => {
    let active = true;
    fetchAuthStatus({ force: true })
      .then((status) => {
        if (!active) return;
        if (status.requireLogin !== false && !status.authenticated) {
          const next = window.location.pathname + window.location.search;
          navigate(`/login${next && next !== "/dashboard" ? `?next=${encodeURIComponent(next)}` : ""}`, { replace: true });
          return;
        }
        setState({ status: "ready", error: null });
      })
      .catch(() => active && setState({ status: "error", error: "Could not reach the JB-Router API." }));
    return () => {
      active = false;
    };
  }, []);

  if (state.status === "ready") return children;
  if (state.status === "error") {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 bg-bg lg-stage text-center">
        <BrandLoader label={state.error} idle />
        <button type="button" onClick={() => window.location.reload()} className="jb-press rounded-full bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90">
          Retry
        </button>
      </div>
    );
  }
  return (
    <div className="flex h-dvh items-center justify-center bg-bg lg-stage">
      <BrandLoader label="Loading your workspace…" />
    </div>
  );
}

function Page({ route, pathname }) {
  const Comp = route.component;
  return (
    <PageBoundary resetKey={pathname}>
      <Suspense fallback={route.layout === "dashboard" ? <PageSkeleton /> : <div className="flex h-dvh items-center justify-center bg-bg lg-stage"><BrandLoader /></div>}>
        {/* Re-keyed per path so every navigation plays the enter transition. */}
        <div key={pathname} className={route.layout === "dashboard" ? `jb-page-enter${route.fullBleed ? " h-full flex flex-col" : ""}` : "jb-fade-in"}>
          <Comp />
        </div>
      </Suspense>
    </PageBoundary>
  );
}

function useDocumentTitle(route) {
  useEffect(() => {
    document.title = `${APP_INFO.name} - ${APP_INFO.tagline}`;
  }, [route]);
}

function Shell({ route, pathname }) {
  useDocumentTitle(route);
  if (!route) {
    return pathname.startsWith("/dashboard") ? (
      <AuthGate>
        <DashboardLayout>
          <NotFoundPage />
        </DashboardLayout>
      </AuthGate>
    ) : (
      <div className="min-h-dvh bg-bg lg-stage p-6">
        <NotFoundPage home="/login" />
      </div>
    );
  }
  if (route.redirect) return <Redirect to={route.redirect} />;
  if (route.layout === "dashboard") {
    return (
      <AuthGate>
        <DashboardLayout>
          <Page route={route} pathname={pathname} />
        </DashboardLayout>
        <Suspense fallback={null}>
          <UpdatePrompt />
        </Suspense>
      </AuthGate>
    );
  }
  return <Page route={route} pathname={pathname} />;
}

export default function App() {
  return (
    <ThemeProvider>
      <RuntimeI18nProvider>
        <RouteProgress />
        <RouterView routes={routes}>{({ route, pathname }) => <Shell route={route} pathname={pathname} />}</RouterView>
      </RuntimeI18nProvider>
    </ThemeProvider>
  );
}
