import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type Me, onSignedOut, setLab, setSignedIn, shouldRetry } from "./api.ts";
import { rememberedLab, rememberLab, type Session, SessionContext } from "./components/Session.tsx";
import { Notice, Shell } from "./components/Shell.tsx";
import "./index.css";
import { JobPage } from "./pages/JobPage.tsx";
import { JobsPage } from "./pages/JobsPage.tsx";
import { LabList } from "./pages/LabsPage.tsx";
import { LinePage } from "./pages/LinePage.tsx";
import { OperatorPage } from "./pages/OperatorPage.tsx";
import { PlanPage } from "./pages/PlanPage.tsx";
import { ReviewPage } from "./pages/ReviewPage.tsx";
import { RunsPage } from "./pages/RunsPage.tsx";
import { SignInPage } from "./pages/SignInPage.tsx";
import { UploadPage } from "./pages/UploadPage.tsx";
import { UploadsPage } from "./pages/UploadsPage.tsx";
import { WorldPage } from "./pages/WorldPage.tsx";
import { YourLabPage } from "./pages/YourLabPage.tsx";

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

// Uploads and jobs are a lab's, over the database (ADR 30).
const plans = createRoute({ getParentRoute: () => root, path: "/plans", component: UploadsPage });
const upload = createRoute({
  getParentRoute: () => root,
  path: "/plans/$upload",
  component: function Upload() {
    const params = upload.useParams();
    return <UploadPage id={params.upload} />;
  },
});
const jobs = createRoute({ getParentRoute: () => root, path: "/jobs", component: JobsPage });
const job = createRoute({
  getParentRoute: () => root,
  path: "/jobs/$job",
  component: function Job() {
    const params = job.useParams();
    return <JobPage id={params.job} />;
  },
});

const yourLab = createRoute({ getParentRoute: () => root, path: "/lab", component: YourLabPage });
const operator = createRoute({
  getParentRoute: () => root,
  path: "/operator",
  component: OperatorPage,
});

const router = createRouter({
  routeTree: root.addChildren([
    runs,
    plan,
    plans,
    upload,
    jobs,
    job,
    line,
    world,
    review,
    yourLab,
    operator,
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

/** The lab to work in: the one picked before, if they're still in it, else their only one. */
function startingLab(me: Extract<Me, { mode: "signed-in" }>): string | null {
  const kept = rememberedLab();
  if (kept && me.labs.some((each) => each.slug === kept)) return kept;
  return me.labs.length === 1 ? (me.labs[0]?.slug ?? null) : null;
}

/**
 * Asks who's using the app first (ADR 29). Run folders go straight to the runs. Over the database,
 * someone signs in, picks a lab if they're in more than one, and works in it.
 */
function App() {
  const client = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Number.POSITIVE_INFINITY });
  const [lab, pick] = useState<string | null>(null);
  useEffect(() => {
    // A session that ends while the app is open sends it back to signing in.
    onSignedOut(() => void client.invalidateQueries({ queryKey: ["me"] }));
  }, [client]);
  if (me.isPending) return <p className="p-6 text-sm text-slate-600">Opening...</p>;
  if (me.isError)
    return <p className="p-6 text-sm">The admin app's API didn't answer: {me.error.message}</p>;
  const answer = me.data;
  const signedIn = (next: Me) => {
    client.setQueryData(["me"], next);
    client.removeQueries({ predicate: (query) => query.queryKey[0] !== "me" });
  };
  if (answer.mode === "signed-out") {
    setSignedIn(null);
    return (
      <main className="min-h-screen bg-slate-50 px-6 py-12 text-slate-900">
        <SignInPage hosted={answer.hosted} labsExist={answer.labsExist} onSignedIn={signedIn} />
      </main>
    );
  }
  let session: Session = { me: answer, lab: null };
  if (answer.mode === "signed-in") {
    setSignedIn(answer.name);
    const chosen = lab ?? startingLab(answer);
    if (chosen === null && answer.labs.length > 1) {
      return (
        <main className="min-h-screen bg-slate-50 px-6 py-12 text-slate-900">
          <LabList
            labs={answer.labs}
            onPick={(slug) => {
              rememberLab(slug);
              pick(slug);
            }}
          />
        </main>
      );
    }
    if (chosen === null && !answer.operator) {
      return (
        <main className="min-h-screen bg-slate-50 px-6 py-12 text-slate-900">
          <Notice>You aren't in a lab yet. Ask a lab's owner to add you.</Notice>
        </main>
      );
    }
    setLab(chosen);
    session = { me: answer, lab: chosen };
  }
  return (
    <SessionContext.Provider value={session}>
      <RouterProvider router={router} />
    </SessionContext.Provider>
  );
}

const element = document.getElementById("root");
if (element) {
  createRoot(element).render(
    <StrictMode>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: shouldRetry } } })}
      >
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
}
