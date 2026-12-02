import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Shell } from "./components/Shell.tsx";
import "./index.css";
import { LinePage } from "./pages/LinePage.tsx";
import { PlanPage } from "./pages/PlanPage.tsx";
import { ReviewPage } from "./pages/ReviewPage.tsx";
import { RunsPage } from "./pages/RunsPage.tsx";
import { WorldPage } from "./pages/WorldPage.tsx";

const root = createRootRoute({
  component: () => (
    <Shell>
      <Outlet />
    </Shell>
  ),
});
const runs = createRoute({ getParentRoute: () => root, path: "/", component: RunsPage });
const plan = createRoute({ getParentRoute: () => root, path: "/plan", component: PlanPage });
const line = createRoute({
  getParentRoute: () => root,
  path: "/runs/$run",
  component: function Line() {
    const { run } = line.useParams();
    return <LinePage run={run} />;
  },
});
const world = createRoute({
  getParentRoute: () => root,
  path: "/runs/$run/worlds/$world",
  component: function World() {
    const params = world.useParams();
    return <WorldPage run={params.run} world={params.world} />;
  },
});
const review = createRoute({
  getParentRoute: () => root,
  path: "/runs/$run/review",
  component: function Review() {
    const { run } = review.useParams();
    return <ReviewPage run={run} />;
  },
});

const router = createRouter({
  routeTree: root.addChildren([runs, plan, line, world, review]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const element = document.getElementById("root");
if (element) {
  createRoot(element).render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
