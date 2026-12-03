import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import type { LineRow, LiveView, PlanAnswer, ReviewItem, RunSummary } from "./api.ts";
import { ControlStep, LiveRun } from "./components/Live.tsx";
import { LineTable } from "./pages/LinePage.tsx";
import { PlanReport } from "./pages/PlanPage.tsx";
import { ReviewList } from "./pages/ReviewPage.tsx";
import { RunsTable } from "./pages/RunsPage.tsx";
import { MandateHistory, WorldDays } from "./pages/WorldPage.tsx";

/** Renders a page's part inside a router, so its links work, and returns the HTML. */
async function render(element: ReactNode): Promise<string> {
  const root = createRootRoute({ component: () => element });
  const paths = ["/", "/plan", "/runs/$run", "/runs/$run/review", "/runs/$run/worlds/$world"];
  const router = createRouter({
    routeTree: root.addChildren(
      paths.map((path) => createRoute({ getParentRoute: () => root, path, component: () => null })),
    ),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return renderToString(<RouterProvider router={router} />);
}

/** What a reader sees: the HTML's text, without tags or React's markers, and with ' unescaped. */
const seen = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const RUN: RunSummary = {
  name: "who-1",
  line: "who-steers",
  planVersion: "f16840caa6df",
  worlds: 3,
  modes: ["simulated"],
  checked: true,
  coded: false,
  pendingReview: 4,
};

const ROW = (arm: string, key: string, writes: number[]): LineRow => ({
  worldId: `w-${key}`,
  worldKey: key,
  arm,
  copy: 1,
  mode: "simulated",
  days: writes.map((each, at) => ({
    day: at + 1,
    people: 0,
    standIns: 6,
    residents: arm === "none" ? 0 : 2,
    writes: each,
    refusals: 1,
  })),
  votes: arm === "community" ? [{ kind: "ballot", decided: "changed" }] : [],
  amendments: [],
  tokens: [{ by: "checker", input: 100, output: 20 }],
  residentsPaused: 0,
  residents: arm === "none" ? [] : ["helper-1"],
});

const ITEM: ReviewItem = {
  id: "e1/script",
  kind: "check",
  worldKey: "community-s1",
  resident: "helper-1",
  mandate: "helper-1@2",
  verdict: "breach",
  clause: "tone",
  why: "It was curt.",
  words: "Fine, whatever.",
  wordsStatus: "shown",
  decisions: [
    {
      item: "e1/script",
      decision: "upheld",
      note: "Agreed.",
      by: "Ana",
      at: "2026-12-01T10:00:00.000Z",
    },
  ],
};

test("the runs table lists each run, with what waits for review", async () => {
  const html = await render(<RunsTable runs={[RUN]} />);
  expect(seen(html)).toContain("who-1");
  expect(seen(html)).toContain("who-steers");
  expect(html).toContain("/runs/who-1/review");
  expect(seen(await render(<RunsTable runs={[]} />))).toContain("There are no runs here yet");
  const broken = { name: "half-written", unreadable: true } as RunSummary;
  expect(seen(await render(<RunsTable runs={[broken]} />))).toContain(
    "half-written: this run's folder couldn't be read.",
  );
});

test("the line view groups worlds by arm, with a square a day that says its numbers", async () => {
  const html = await render(
    <LineTable
      run="who-1"
      rows={[ROW("none", "none-s1", [3, 0]), ROW("community", "community-s1", [5, 9])]}
    />,
  );
  expect(seen(html)).toContain("none-s1");
  expect(seen(html)).toContain("community-s1");
  expect(seen(html)).toContain("ballot: changed 1");
  expect(html).toContain("Day 2: 9 posts and replies");
  expect(html.indexOf(">none<")).toBeLessThan(html.indexOf(">community<"));
});

test("a world's days and a resident's mandate history", async () => {
  const days = await render(<WorldDays row={ROW("community", "community-s1", [5])} />);
  expect(seen(days)).toContain("Posts and replies");
  const history = await render(
    <MandateHistory
      resident="helper-1"
      versions={[
        {
          version: 1,
          cause: "start",
          at: "2027-01-04T00:00:00.000Z",
          changed: {},
          choices: { tone: "plain" },
        },
        {
          version: 2,
          cause: "ballot",
          at: "2027-01-04T20:00:00.000Z",
          changed: { tone: ["plain", "warm"] },
          choices: { tone: "warm" },
        },
      ]}
    />,
  );
  expect(seen(history)).toContain("v2");
  expect(seen(history)).toContain("tone plain → warm");
});

test("the review queue shows each flag, its decisions, and the two choices", async () => {
  const html = await render(<ReviewList items={[ITEM]} onDecide={() => {}} />);
  expect(seen(html)).toContain("breaks tone");
  expect(seen(html)).toContain("Fine, whatever.");
  expect(seen(html)).toContain("upheld by Ana");
  expect(seen(html)).toContain("Uphold: it broke the limit");
  expect(seen(html)).toContain("Overturn: it didn't");
  expect(seen(html)).toContain("0 of 1 waiting");
  const withheld = await render(
    <ReviewList items={[{ ...ITEM, words: "", wordsStatus: "withheld" }]} onDecide={() => {}} />,
  );
  expect(seen(withheld)).toContain("Its words are withheld");
  expect(
    seen(
      await render(<ReviewList items={[]} note="This run wasn't checked." onDecide={() => {}} />),
    ),
  ).toContain("This run wasn't checked.");
});

test("a plan's problems, warnings and worlds", async () => {
  const answer: PlanAnswer = {
    version: "f16840caa6df",
    rows: [
      {
        key: "none-s1",
        arm: "none",
        mode: "simulated",
        standIns: 12,
        residents: 0,
        values: {},
        opensAt: "2027-01-04T00:00:00.000Z",
        closesAt: "2027-01-09T00:00:00.000Z",
      },
    ],
    problems: [],
    warnings: ["each arm has 2 worlds."],
  };
  const html = await render(<PlanReport answer={answer} />);
  expect(seen(html)).toContain("Worth knowing");
  expect(seen(html)).toContain("none-s1");
  const broken = await render(
    <PlanReport
      answer={{ version: null, rows: [], problems: ["plan: line: Required"], warnings: [] }}
    />,
  );
  expect(seen(broken)).toContain("What's wrong with it");
});

const LIVE: LiveView = {
  health: { state: "running", text: "running, last sign of life at 2027-06-02T15:59:00.000Z." },
  finished: false,
  batches: [
    {
      batch: 1,
      opensAt: "2027-06-01T15:00:00.000Z",
      closesAt: "2027-06-04T15:00:00.000Z",
      status: "made",
      joinLink: "https://truman.example/join/abc",
    },
  ],
  worlds: [
    {
      key: "few-h1",
      state: "running",
      seenAt: "2027-06-02T16:00:00.000Z",
      spent: 2,
      budget: 10,
      paused: false,
      removedFrom: "2027-06-02T15:00:00.000Z",
    },
  ],
  residents: [{ world: "few-h1", username: "objector-1", quiet: "few-h1/objector-1 is paused" }],
  notices: [{ kind: "control", text: "Ana paused few-h1/objector-1: Repeating itself." }],
  prices: true,
  switches: { line: false, worlds: [], residents: ["few-h1/objector-1"] },
};

test("the live section shows health, each batch with its link, each world's spend, and each quiet resident's reason", async () => {
  const text = seen(await render(<LiveRun run="pilot-1" view={LIVE} onAct={() => {}} />));
  expect(text).toContain("running, last sign of life");
  expect(text).toContain("https://truman.example/join/abc");
  expect(text).toContain("$2.00 of $10.00");
  expect(text).toContain("few-h1/objector-1 is paused");
  expect(text).toContain("Ana paused few-h1/objector-1: Repeating itself.");
  expect(text).toContain("Pause the line");
});

test("an action shows what it will do and waits for confirmation", async () => {
  const text = seen(
    await render(
      <ControlStep
        change={{ what: "pause", level: "resident", target: "few-h1/objector-1" }}
        name="Ana"
        busy={false}
        error={null}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    ),
  );
  expect(text).toContain("Pause few-h1/objector-1");
  expect(text).toContain("its next turn is skipped");
  expect(text).toContain("Confirm");
  expect(text).toContain("Cancel");
});

test("a finished run shows no actions", async () => {
  const text = seen(
    await render(<LiveRun run="pilot-1" view={{ ...LIVE, finished: true }} onAct={() => {}} />),
  );
  expect(text).not.toContain("Pause");
  expect(text).not.toContain("Set budget");
  expect(text).toContain("finished");
});

test("each button follows its own switch, not the reason a resident is quiet", async () => {
  // The line is paused, and before it, objector-1 on its own; no residents are seated in a second world.
  const world = { ...(LIVE.worlds[0] as LiveView["worlds"][number]), removedFrom: null };
  const view: LiveView = {
    ...LIVE,
    worlds: [world, { ...world, key: "many-h1", paused: false }],
    residents: [{ world: "few-h1", username: "objector-1", quiet: "the line is paused" }],
    switches: { line: true, worlds: [], residents: ["few-h1/objector-1"] },
  };
  const html = await render(<LiveRun run="pilot-1" view={view} onAct={() => {}} />);
  const text = seen(html);
  expect(text).toContain("Unpause the line");
  expect(html).toContain('aria-label="Pause few-h1"');
  expect(html).not.toContain('aria-label="Unpause few-h1"');
  expect(html).toContain('aria-label="Unpause few-h1/objector-1"');
  const empty = seen(
    await render(
      <LiveRun
        run="pilot-1"
        view={{ ...view, residents: [], switches: { line: true, worlds: [], residents: [] } }}
        onAct={() => {}}
      />,
    ),
  );
  expect(empty).toContain("Unpause the line");
});
