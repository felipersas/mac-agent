import {
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import { HistoryPage } from "@/features/history/history-page.tsx";
import { parseHistorySearch } from "@/features/history/search.ts";
import { OverviewPage } from "@/features/overview/overview-page.tsx";
import { PlaceholderPage } from "@/features/placeholders/placeholder-page.tsx";
import { SettingsPage } from "@/features/settings/settings-page.tsx";
import { Shell } from "./shell.tsx";

const rootRoute = createRootRoute({ component: Shell });

const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: OverviewPage,
});

const historyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/history",
  // The range lives in the URL so a view can be restored and linked to.
  validateSearch: parseHistorySearch,
  component: HistoryPage,
});

const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat",
  component: () => (
    <PlaceholderPage
      title="Chat"
      description="Ask why your Mac is slow and get an answer backed by the recorded history. It arrives with the agent."
    />
  ),
});

const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports",
  component: () => (
    <PlaceholderPage
      title="Reports"
      description="Investigations and scheduled reports with charts will be listed here."
    />
  ),
});

const actionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/actions",
  component: () => (
    <PlaceholderPage
      title="Actions"
      description="Cleanup and optimization proposals will wait here for your approval. Nothing ever runs without it."
    />
  ),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  overviewRoute,
  historyRoute,
  chatRoute,
  reportsRoute,
  actionsRoute,
  settingsRoute,
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, ...(history === undefined ? {} : { history }) });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
