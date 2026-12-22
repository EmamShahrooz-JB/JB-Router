import { lazy } from "react";
import { createRoutes } from "./lib/router.jsx";
import { withMachineId } from "./pages/withMachineId.jsx";

const D = "/dashboard";
const dash = (path, component, extra = {}) => ({ path: `${D}${path}`, layout: "dashboard", component, ...extra });

const EndpointPage = withMachineId(() => import("@/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js"));

export const routes = createRoutes([
  { path: "/", redirect: D },
  { path: "/landing", redirect: "/login" },
  { path: "/login", layout: "bare", component: lazy(() => import("./pages/LoginPage.jsx")) },
  { path: "/callback", layout: "bare", component: lazy(() => import("@/app/callback/page.js")) },

  dash("", EndpointPage),
  dash("/endpoint", EndpointPage),
  dash("/providers", lazy(() => import("@/app/(dashboard)/dashboard/providers/page.js"))),
  dash("/providers/new", lazy(() => import("@/app/(dashboard)/dashboard/providers/new/page.js"))),
  dash("/providers/:id", lazy(() => import("@/app/(dashboard)/dashboard/providers/[id]/page.js"))),
  dash("/basic-chat", lazy(() => import("@/app/(dashboard)/dashboard/basic-chat/BasicChatPageClient.js")), { fullBleed: true }),
  dash("/combos", lazy(() => import("@/app/(dashboard)/dashboard/combos/page.js"))),
  dash("/usage", lazy(() => import("@/app/(dashboard)/dashboard/usage/page.js"))),
  dash("/quota", lazy(() => import("@/app/(dashboard)/dashboard/usage/components/ProviderLimits/index.js"))),
  dash("/token-saver", lazy(() => import("@/app/(dashboard)/dashboard/token-saver/TokenSaverClient.js"))),
  dash("/cli-tools", lazy(() => import("./pages/CliToolsPage.jsx"))),
  dash("/cli-tools/:toolId", lazy(() => import("./pages/CliToolDetailPage.jsx"))),
  dash("/media-providers/web", lazy(() => import("@/app/(dashboard)/dashboard/media-providers/web/page.js"))),
  dash("/media-providers/combo/:id", lazy(() => import("@/app/(dashboard)/dashboard/media-providers/combo/[id]/page.js"))),
  dash("/media-providers/:kind", lazy(() => import("@/app/(dashboard)/dashboard/media-providers/[kind]/page.js"))),
  dash("/media-providers/:kind/:id", lazy(() => import("@/app/(dashboard)/dashboard/media-providers/[kind]/[id]/page.js"))),
  dash("/proxy-pools", lazy(() => import("@/app/(dashboard)/dashboard/proxy-pools/page.js"))),
  dash("/skills", lazy(() => import("@/app/(dashboard)/dashboard/skills/page.js"))),
  dash("/console-log", lazy(() => import("@/app/(dashboard)/dashboard/console-log/ConsoleLogClient.js"))),
  dash("/translator", lazy(() => import("@/app/(dashboard)/dashboard/translator/page.js"))),
  dash("/settings/pricing", lazy(() => import("@/app/(dashboard)/dashboard/settings/pricing/page.js"))),
  dash("/profile", lazy(() => import("@/app/(dashboard)/dashboard/profile/page.js"))),
  dash("/jb-router", lazy(() => import("./pages/JbRouterPage.jsx"))),
  dash("/versions", lazy(() => import("./pages/VersionsPage.jsx"))),
  dash("/about", lazy(() => import("./pages/AboutPage.jsx"))),
]);
