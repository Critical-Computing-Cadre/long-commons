import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
import type {
  Checked,
  Job,
  LaunchView,
  LineRow,
  LiveView,
  PlanAnswer,
  ReviewItem,
  RunSummary,
  Signoff,
  UploadSummary,
} from "./api.ts";
import { type LabSecrets, type LabToken, reviewerName, setSignedIn } from "./api.ts";
import { CsvTable, parseCsv } from "./components/CsvTable.tsx";
import { ControlStep, LiveRun } from "./components/Live.tsx";
import { SessionContext } from "./components/Session.tsx";
import { Shell } from "./components/Shell.tsx";
import { JobReport } from "./pages/JobPage.tsx";
import { JobsTable } from "./pages/JobsPage.tsx";
import { LabList } from "./pages/LabsPage.tsx";
import { endNameMatches, LaunchPanel, LineTable, RunMeasures } from "./pages/LinePage.tsx";
import { OperatorTable } from "./pages/OperatorPage.tsx";
import { PlanReport } from "./pages/PlanPage.tsx";
import { ReviewList } from "./pages/ReviewPage.tsx";
import { RunsTable, runsAbout } from "./pages/RunsPage.tsx";
import { SignInForm } from "./pages/SignInPage.tsx";
import { LaunchSignoff, shownRun, UploadReport } from "./pages/UploadPage.tsx";
import { UploadsTable } from "./pages/UploadsPage.tsx";
import { MandateHistory, WorldDays } from "./pages/WorldPage.tsx";
import {
  copyText,
  MemberTable,
  SecretsPanel,
  StarterBudget,
  TokensPanel,
} from "./pages/YourLabPage.tsx";

/** Renders a page's part inside a router, so its links work, and returns the HTML. */
async function render(element: ReactNode): Promise<string> {
  const root = createRootRoute({ component: () => element });
  const paths = [
    "/",
    "/plan",
    "/lab",
    "/operator",
    "/runs/$run",
    "/runs/$run/review",
    "/runs/$run/worlds/$world",
    "/plans",
    "/plans/$upload",
    "/jobs",
    "/jobs/$job",
  ];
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
  launch: null,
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

const SIGNED_IN = {
  mode: "signed-in" as const,
  name: "Ana",
  email: "ana@a.org",
  operator: false,
  labs: [
    { slug: "a", name: "Lab A", role: "owner" as const, status: "approved" as const },
    { slug: "w", name: "Waiting lab", role: "owner" as const, status: "pending" as const },
  ],
};

test("the sign-in form has email and password, and an Apply link only when hosted", async () => {
  const form = (hosted: boolean) =>
    render(
      <SignInForm
        hosted={hosted}
        labsExist
        busy={false}
        error={null}
        onSignIn={() => {}}
        onApply={() => {}}
      />,
    );
  const plain = await form(false);
  expect(plain).toContain('type="email"');
  expect(plain).toContain('type="password"');
  expect(seen(plain)).toContain("Sign in");
  expect(seen(plain)).not.toContain("Apply");
  expect(seen(await form(true))).toContain("Apply for an account for your lab");
});

test("with no labs, the sign-in page says to set one up on the server", async () => {
  const text = seen(
    await render(
      <SignInForm
        hosted={false}
        labsExist={false}
        busy={false}
        error={null}
        onSignIn={() => {}}
        onApply={() => {}}
      />,
    ),
  );
  expect(text).toContain("There are no labs yet. On the server, run commons lab setup.");
});

test("the lab picker lists each lab with its role, and a pending lab says it's waiting for approval", async () => {
  const text = seen(await render(<LabList labs={SIGNED_IN.labs} onPick={() => {}} />));
  expect(text).toContain("Lab A");
  expect(text).toContain("owner");
  expect(text).toContain("Waiting lab");
  expect(text).toContain("waiting for approval");
});

test("the review and change forms ask no name when signed in, and do for run folders", async () => {
  setSignedIn(null);
  const step = (signedIn: boolean) =>
    render(
      <ControlStep
        change={{ what: "pause", level: "line", target: "" }}
        name="Ana"
        signedIn={signedIn}
        busy={false}
        error={null}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
  expect(seen(await step(false))).toContain("Your name");
  expect(seen(await step(true))).not.toContain("Your name");
  // The review page asks for a name only while it has none: signed in, it's the account's.
  setSignedIn("Ana");
  expect(reviewerName()).toBe("Ana");
  setSignedIn(null);
});

test("Your lab lists members with roles, and shows a new password once, in the add form's result", async () => {
  const members = [
    { accountId: "1", email: "ana@a.org", name: "Ana", role: "owner" as const },
    { accountId: "2", email: "cy@a.org", name: "Cy", role: "viewer" as const },
  ];
  const table = (added: { email: string; password: string | null } | null) =>
    render(
      <MemberTable
        members={members}
        added={added}
        error={null}
        busy={false}
        onAdd={() => {}}
        onRole={() => {}}
        onRemove={() => {}}
      />,
    );
  const text = seen(await table({ email: "ed@a.org", password: "pw-shown-once" }));
  expect(text).toContain("Ana");
  expect(text).toContain("cy@a.org");
  expect(text).toContain("pw-shown-once");
  expect(seen(await table(null))).not.toContain("pw-shown-once");
  expect(seen(await table({ email: "ana@a.org", password: null }))).toContain(
    "already had an account",
  );
});

test("Your lab shows each key and grant as set or not, and the form only to an owner", async () => {
  const data: LabSecrets = {
    canKeep: true,
    secrets: [
      {
        kind: "anthropic",
        last4: "1234",
        url: null,
        setBy: "Ana",
        setAt: "2026-12-01T10:00:00.000Z",
      },
      {
        kind: "truman:norms",
        last4: "abcd",
        url: "https://truman.test",
        setBy: "Ana",
        setAt: "2026-12-02T10:00:00.000Z",
      },
    ],
  };
  const panel = (shown: LabSecrets, owner: boolean) =>
    render(
      <SecretsPanel
        data={shown}
        owner={owner}
        error={null}
        busy={false}
        onSet={() => {}}
        onClear={() => {}}
      />,
    );
  const owners = seen(await panel(data, true));
  expect(owners).toContain("Anthropic key");
  expect(owners).toMatch(/Anthropic key Set/);
  expect(owners).toMatch(/OpenAI key Not set/);
  expect(owners).toMatch(/Alert webhook Not set/);
  expect(owners).toContain("Truman 3 grant: norms");
  expect(owners).toContain("ends 1234");
  expect(owners).toContain("set by Ana on 2026-12-01");
  expect(owners).toContain("Save");
  const editors = seen(
    await panel(
      { canKeep: true, secrets: [{ kind: "anthropic" }, { kind: "truman:norms" }] },
      false,
    ),
  );
  expect(editors).toMatch(/Anthropic key Set/);
  expect(editors).toMatch(/OpenAI key Not set/);
  expect(editors).not.toContain("ends ");
  expect(editors).not.toContain("Save");
  expect(editors).not.toContain("Clear");
  expect(seen(await panel({ canKeep: false, secrets: [] }, true))).toContain(
    "The server needs COMMONS_SECRET_KEY to keep keys. Ask whoever runs it.",
  );
});

const TOKEN: LabToken = {
  id: "t1",
  name: "Drew's model",
  role: "editor",
  madeBy: "Dominic",
  madeAt: "2026-12-09T10:00:00.000Z",
  lastUsedAt: "2026-12-09T11:58:00.000Z",
  revokedBy: null,
  revokedAt: null,
};
const TOKENS_NOW = new Date("2026-12-09T12:00:00.000Z");
const tokensPanel = (
  tokens: LabToken[],
  owner: boolean,
  made: { name: string; value: string } | null = null,
) =>
  render(
    <TokensPanel
      tokens={tokens}
      owner={owner}
      made={made}
      busy={false}
      error={null}
      now={TOKENS_NOW}
      onMake={() => {}}
      onRevoke={() => {}}
      onDone={() => {}}
    />,
  );

test("the tokens panel lists name, role, maker and last used, with Revoke for owners only", async () => {
  const never: LabToken = { ...TOKEN, id: "t2", name: "CI", role: "viewer", lastUsedAt: null };
  const owners = seen(await tokensPanel([TOKEN, never], true));
  expect(owners).toContain("Tokens");
  expect(owners).toContain("Drew's model editor made by Dominic, 9 Dec last used 2 min ago");
  expect(owners).toContain("CI viewer made by Dominic, 9 Dec never used");
  expect(owners).toContain("Revoke");
  expect(owners).toContain("Make a token");
  const editors = seen(await tokensPanel([TOKEN, never], false));
  expect(editors).toContain("Drew's model");
  expect(editors).not.toContain("Revoke");
  expect(editors).not.toContain("Make a token");
});

test('a token just made is shown once, with "This won\'t be shown again."', async () => {
  const shown = await tokensPanel([TOKEN], true, { name: "CI", value: "lct_abc123" });
  expect(seen(shown)).toContain("lct_abc123");
  expect(seen(shown)).toContain("This won't be shown again.");
  expect(seen(shown)).toContain("Copy");
  const after = seen(await tokensPanel([TOKEN], true, null));
  expect(after).not.toContain("lct_abc123");
  expect(after).not.toContain("This won't be shown again.");
});

test("copying says it worked only when the clipboard took it", async () => {
  const took: string[] = [];
  expect(await copyText("lct_x", { writeText: async (t) => void took.push(t) })).toBe(true);
  expect(took).toEqual(["lct_x"]);
  expect(await copyText("lct_x", { writeText: () => Promise.reject(new Error("no")) })).toBe(false);
  expect(await copyText("lct_x", undefined)).toBe(false);
});

test("a revoked token is shown as revoked, by whom and when, with no Revoke", async () => {
  const revoked: LabToken = {
    ...TOKEN,
    revokedBy: "Drew",
    revokedAt: "2026-12-08T09:00:00.000Z",
  };
  const text = seen(await tokensPanel([revoked], true));
  expect(text).toContain("revoked by Drew, 8 Dec");
  expect(text).not.toContain("last used");
  expect(text).not.toMatch(/Revoke\b(?! by)/);
});

test("the operator table lists pending labs first, with owners and counts", async () => {
  const lab = (slug: string, status: "pending" | "approved") => ({
    slug,
    name: `Lab ${slug}`,
    status,
    application: { institution: "Somewhere U", study: "Norms" },
    owners: [{ name: `Owner ${slug}`, email: `${slug}@x.org` }],
    starterBudgetUsd: 5,
    jobCap: 10,
    hostUsedUsd: 1.5,
    runsGoing: 2,
    runsStopped: 1,
    counts: {
      runs: 2,
      worlds: 6,
      modelCalls: 40,
      lastSaved: "2027-01-02T03:04:05.000Z",
      uploads: 3,
      jobsWaiting: 1,
      jobsRunning: 1,
      jobsFailedToday: 2,
    },
  });
  const text = seen(
    await render(
      <OperatorTable
        labs={[lab("p", "pending"), lab("q", "approved")]}
        onStatus={() => {}}
        onBudget={() => {}}
        onJobCap={() => {}}
      />,
    ),
  );
  expect(text.indexOf("Lab p")).toBeLessThan(text.indexOf("Lab q"));
  expect(text).toContain("Owner p");
  expect(text).toContain("Somewhere U");
  expect(text).toContain("Approve");
  expect(text).toContain("Suspend");
  expect(text).toMatch(/2 runs.*6 worlds.*40 model calls/);
  expect(text).toMatch(/3 uploads.*1 job waiting.*1 running.*2 failed today/);
});

test("the Shell shows the signed-in name, the lab, Sign out, and Operator only for an operator; for run folders it says on this computer only", async () => {
  const shell = (me: Parameters<typeof SessionContext.Provider>[0]["value"]) =>
    render(
      <SessionContext.Provider value={me}>
        <Shell>
          <p>page</p>
        </Shell>
      </SessionContext.Provider>,
    );
  const ana = seen(await shell({ me: SIGNED_IN, lab: "a" }));
  expect(ana).toContain("Ana");
  expect(ana).toContain("Lab A");
  expect(ana).toContain("Sign out");
  expect(ana).toContain("Your lab");
  expect(ana).not.toContain("Operator");
  expect(seen(await shell({ me: { ...SIGNED_IN, operator: true }, lab: "a" }))).toContain(
    "Operator",
  );
  const folders = seen(await shell({ me: { mode: "folders" }, lab: null }));
  expect(folders).toContain("On this computer only");
  expect(folders).not.toContain("Sign out");
});

test("the runs page says where its runs are: a lab's, or the run folders here", () => {
  expect(runsAbout({ me: SIGNED_IN, lab: "a" })).toBe("Lab A's runs.");
  expect(runsAbout({ me: { mode: "folders" }, lab: null })).toBe(
    "Every run folder under the folder this app was opened on.",
  );
});

const CHECKED = (over: Partial<Checked>): Checked => ({
  path: "plan.yaml",
  kind: "plan",
  line: "norms-tipping",
  version: "abc123def456",
  problems: [],
  warnings: [],
  worlds: 12,
  platform: "fake",
  rows: [],
  ...over,
});

const UPLOAD: UploadSummary = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "norms-tipping",
  by: "Di",
  createdAt: "2026-12-04T12:00:00.000Z",
  checked: [
    CHECKED({ path: "pilot.yaml", platform: "truman3", version: "fedcba987654" }),
    CHECKED({}),
    CHECKED({ path: "broken.yaml", version: null, problems: ["rules: missing.yaml is gone"] }),
    CHECKED({ path: "sweep.yaml", kind: "sweep", worlds: 64 }),
  ],
};

const JOB = (over: Partial<Job>): Job => ({
  id: "22222222-2222-2222-2222-222222222222",
  lab: "a",
  upload: UPLOAD.id,
  kind: "simulate",
  path: "plan.yaml",
  run: "norms-tipping-1",
  by: "Di",
  askedAt: "2026-12-04T12:01:00.000Z",
  state: "done",
  attempts: 1,
  startedAt: "2026-12-04T12:01:02.000Z",
  finishedAt: "2026-12-04T12:01:09.000Z",
  reason: null,
  ...over,
});

test('the uploads list shows each plan\'s version or "has problems"', async () => {
  const text = seen(await render(<UploadsTable uploads={[UPLOAD]} />));
  expect(text).toContain("norms-tipping");
  expect(text).toContain("Di");
  expect(text).toContain("plan.yaml abc123def456");
  expect(text).toContain("broken.yaml has problems");
});

test("an upload's page shows Simulate beside a plan with no problems, and Sweep beside a sweep, for an editor", async () => {
  const editor = seen(await render(<UploadReport upload={UPLOAD} runs={[RUN]} canRun />));
  const button = await render(<UploadReport upload={UPLOAD} runs={[RUN]} canRun />);
  expect(button.match(/>Simulate<\/button>/g)?.length).toBe(1);
  expect(editor).toContain("Sweep");
  expect(editor).toContain("64 worlds");
  expect(editor).toContain("rules: missing.yaml is gone");
  const html = await render(<UploadReport upload={UPLOAD} runs={[RUN]} canRun />);
  expect(html).toContain('value="norms-tipping-1"');
  const viewer = seen(await render(<UploadReport upload={UPLOAD} runs={[]} canRun={false} />));
  expect(viewer).not.toContain("Simulate</button>");
  expect(viewer).not.toMatch(/Simulate(?! runs)/);
  expect(viewer).not.toMatch(/\bSweep\b(?! file)/);
});

test("a plan for another platform shows why it can't run here, without a Simulate button", async () => {
  const only = { ...UPLOAD, checked: [CHECKED({ path: "pilot.yaml", platform: "truman3" })] };
  const text = seen(await render(<UploadReport upload={only} runs={[]} canRun />));
  expect(text).toContain(
    "Simulate runs on the fake platform. This plan is for truman3: Launch runs its human worlds.",
  );
  const html = await render(<UploadReport upload={only} runs={[]} canRun />);
  expect(html).not.toContain(">Simulate</button>");
});

const HUMAN_ROW = {
  key: "few-h1",
  arm: "few",
  mode: "human",
  standIns: 0,
  residents: 1,
  values: {},
  batch: 1,
  opensAt: "2027-06-01T15:00:00.000Z",
  closesAt: "2027-06-04T15:00:00.000Z",
};

const PILOT = {
  ...UPLOAD,
  checked: [CHECKED({ path: "pilot.yaml", platform: "truman3", rows: [HUMAN_ROW] })],
};

const SIGNOFF = (over: Partial<Signoff> = {}): Signoff => ({
  rows: [HUMAN_ROW],
  batches: [{ batch: 1, opensAt: "2027-06-01T15:00:00.000Z" }],
  warnings: ["residents write in live or human worlds with no budget: nothing stops their spend."],
  models: [
    { role: "residents", name: "claude-resident", paidBy: "lab" },
    { role: "checker", name: "checker-placeholder", paidBy: "host" },
    { role: "coder", name: "coder-placeholder", paidBy: null },
  ],
  grant: { study: "commons", url: "https://truman.test", last4: "6789" },
  refusals: [],
  ...over,
});

test("Launch shows the table and the models, and an owner confirms", async () => {
  const owner = await render(
    <QueryClientProvider client={new QueryClient()}>
      <UploadReport upload={PILOT} runs={[]} canRun mayLaunch />
    </QueryClientProvider>,
  );
  expect(owner).toContain(">Launch</button>");
  const html = await render(<LaunchSignoff signoff={SIGNOFF()} suggested="pilot-1" />);
  const text = seen(html);
  expect(text).toContain("few-h1");
  expect(text).toContain("Batch 1 opens at 2027-06-01T15:00:00.000Z.");
  expect(text).toContain("nothing stops their spend.");
  expect(text).toContain("Residents: claude-resident , paid by your lab's key");
  expect(text).toContain("Checker: checker-placeholder , paid by the host's key");
  expect(text).toContain("Coder: coder-placeholder , no key pays for it");
  expect(text).toContain("Truman grant for commons, ending 6789 , at https://truman.test .");
  expect(html).toContain('value="pilot-1"');
  expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Confirm launch/);
  expect(text).toContain("Confirm launch");
});

test("a sign-off with refusals lists them and can't be confirmed", async () => {
  const html = await render(
    <LaunchSignoff
      signoff={SIGNOFF({
        grant: null,
        refusals: [
          "This plan's study is commons. Add your lab's Truman grant for commons on Your lab.",
        ],
      })}
      suggested="pilot-1"
    />,
  );
  expect(seen(html)).toContain("Add your lab's Truman grant for commons on Your lab.");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm launch/);
});

test("an editor sees no Launch", async () => {
  const editor = await render(<UploadReport upload={PILOT} runs={[]} canRun />);
  expect(editor).not.toContain(">Launch</button>");
  const viewer = await render(
    <UploadReport upload={PILOT} runs={[]} canRun={false} mayLaunch={false} />,
  );
  expect(viewer).not.toContain(">Launch</button>");
});

test("the jobs list shows each job's state and reason", async () => {
  const text = seen(
    await render(
      <JobsTable
        jobs={[
          JOB({}),
          JOB({ id: "3", kind: "sweep", path: "sweep.yaml", run: null, state: "running" }),
          JOB({ id: "4", state: "failed", reason: "a is suspended." }),
        ]}
      />,
    ),
  );
  expect(text).toContain("done");
  expect(text).toContain("running");
  expect(text).toContain("failed");
  expect(text).toContain("a is suspended.");
  expect(text).toContain("norms-tipping-1");
});

test("a sweep job's page shows steady.csv as a table, with three downloads", async () => {
  const files = [
    { path: "norms.csv", text: "point,day\n1,1\n" },
    { path: "points.jsonl", text: "{}\n" },
    { path: "steady.csv", text: "point,arm,offenseRate\n1,none,0.25\n2,none,0.5\n" },
  ];
  const html = await render(
    <JobReport
      job={JOB({ kind: "sweep", path: "sweep.yaml", run: null, log: "Minds: the script." })}
      files={files}
    />,
  );
  const text = seen(html);
  expect(text).toContain("offenseRate");
  expect(text).toContain("0.25");
  for (const name of ["steady.csv", "norms.csv", "points.jsonl"]) {
    expect(text).toContain(`Download ${name}`);
  }
  expect(text).toContain("Minds: the script.");
});

test("a simulation job's page links to its run, and a failed one says why", async () => {
  const done = await render(<JobReport job={JOB({ log: "" })} files={[]} />);
  expect(done).toContain('href="/runs/norms-tipping-1"');
  const failed = seen(
    await render(
      <JobReport job={JOB({ state: "failed", reason: "a is suspended." })} files={[]} />,
    ),
  );
  expect(failed).toContain("a is suspended.");
});

test("a run's page shows its measures as tables, and an export download", async () => {
  const text = seen(
    await render(
      <RunMeasures
        run="norms-1"
        measures={[{ name: "participation", csv: "arm,people\nnone,15\n" }]}
      />,
    ),
  );
  expect(text).toContain("participation");
  expect(text).toContain("none");
  expect(text).toContain("15");
  expect(text).toContain("Download the run");
});

test("parseCsv reads quoted fields with commas and quotes in them", () => {
  expect(parseCsv('a,b\n"x, y","say ""hi"""\n1,\n')).toEqual([
    ["a", "b"],
    ["x, y", 'say "hi"'],
    ["1", ""],
  ]);
  expect(parseCsv("a\r\nb\r\n")).toEqual([["a"], ["b"]]);
});

test("a CSV table shows its header and rows", async () => {
  const text = seen(await render(<CsvTable csv={"arm,rate\nnone,0.5\n"} />));
  expect(text).toContain("arm");
  expect(text).toContain("0.5");
});

test("the run name follows the suggestion until the person types one, then keeps theirs", () => {
  expect(shownRun(null, "norms-tipping-1")).toBe("norms-tipping-1");
  expect(shownRun(null, "norms-tipping-2")).toBe("norms-tipping-2");
  expect(shownRun("mine", "norms-tipping-2")).toBe("mine");
  expect(shownRun("", "norms-tipping-2")).toBe("");
});

const LAUNCH = (over: Partial<LaunchView>): LaunchView => ({
  job: "33333333-3333-3333-3333-333333333333",
  state: "running",
  question: null,
  reason: null,
  note: null,
  ...over,
});
const NOW = () => {};

test("a stopped run shows its question and both answers", async () => {
  const launch = LAUNCH({
    state: "stopped",
    question: "I can't tell whether Truman made world few-h1.",
  });
  const html = await render(
    <LaunchPanel run="pilot-1" launch={launch} mayAct mayEnd={false} onAsk={NOW} />,
  );
  const text = seen(html);
  expect(text).toContain("Stopped.");
  expect(text).toContain("I can't tell whether Truman made world few-h1.");
  expect(html).toContain(">Nothing was made</button>");
  expect(html).toContain(">It was made</button>");
  expect(html).toContain("Id of what was made");
  expect(html).not.toContain(">Carry on</button>");
  expect(html).not.toContain(">Stop</button>");
});

test("a stopped run whose answer was refused shows the question again, with why", async () => {
  const launch = LAUNCH({
    state: "stopped",
    question: "I can't tell whether Truman made world few-h1.",
    reason: "seat-9 is one of this run's own seats or worlds. Check the id.",
  });
  const html = await render(
    <LaunchPanel run="pilot-1" launch={launch} mayAct mayEnd={false} onAsk={NOW} />,
  );
  const text = seen(html);
  expect(text).toContain("I can't tell whether Truman made world few-h1.");
  expect(text).toContain("seat-9 is one of this run's own seats or worlds. Check the id.");
  expect(html).toContain(">It was made</button>");
  expect(html).not.toContain(">Carry on</button>");
});

test("a run stopped for another reason shows the reason and Carry on", async () => {
  const launch = LAUNCH({ state: "stopped", reason: "Stopped by Di: Looks wrong" });
  const html = await render(
    <LaunchPanel run="pilot-1" launch={launch} mayAct mayEnd={false} onAsk={NOW} />,
  );
  expect(seen(html)).toContain("Stopped by Di: Looks wrong");
  expect(html).toContain(">Carry on</button>");
  expect(html).not.toContain(">Nothing was made</button>");
});

test("a running run offers Stop with a reason box", async () => {
  const html = await render(
    <LaunchPanel run="pilot-1" launch={LAUNCH({})} mayAct mayEnd={false} onAsk={NOW} />,
  );
  expect(html).toContain(">Stop</button>");
  expect(seen(html)).toContain("Why you're stopping it");
});

test("End needs the run's name typed", async () => {
  const html = await render(
    <LaunchPanel run="pilot-1" launch={LAUNCH({})} mayAct mayEnd onAsk={NOW} />,
  );
  const text = seen(html);
  expect(text).toContain("Type the run's name, pilot-1, to end it.");
  expect(text).toContain("People in open worlds lose them");
  expect(text).toContain("research team's and the IRB's decision");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>End<\/button>/);
  expect(endNameMatches("pilot-1", "pilot-1")).toBe(true);
  expect(endNameMatches("pilot-", "pilot-1")).toBe(false);
  expect(endNameMatches("Pilot-1", "pilot-1")).toBe(false);
  expect(endNameMatches("", "")).toBe(false);
});

test("an editor sees Stop but no End", async () => {
  const html = await render(
    <LaunchPanel run="pilot-1" launch={LAUNCH({})} mayAct mayEnd={false} onAsk={NOW} />,
  );
  expect(html).toContain(">Stop</button>");
  expect(seen(html)).not.toContain("to end it");
});

test("a viewer sees no buttons", async () => {
  for (const launch of [
    LAUNCH({}),
    LAUNCH({ state: "stopped", question: "Which seat?" }),
    LAUNCH({ state: "stopped", reason: "Stopped by Di." }),
  ]) {
    const html = await render(
      <LaunchPanel run="pilot-1" launch={launch} mayAct={false} mayEnd={false} onAsk={NOW} />,
    );
    expect(html).not.toContain("<button");
  }
});

test("the operator table shows each lab's starter budget, what the host paid and its runs, with a form to change it", async () => {
  const lab = (slug: string, starterBudgetUsd: number | null) => ({
    slug,
    name: `Lab ${slug}`,
    status: "approved" as const,
    application: null,
    owners: [],
    starterBudgetUsd,
    jobCap: 10,
    hostUsedUsd: 1.5,
    runsGoing: 2,
    runsStopped: 1,
    counts: {
      runs: 0,
      worlds: 0,
      modelCalls: 0,
      lastSaved: null,
      uploads: 0,
      jobsWaiting: 0,
      jobsRunning: 0,
      jobsFailedToday: 0,
    },
  });
  const text = seen(
    await render(
      <OperatorTable
        labs={[lab("p", 5), lab("q", null)]}
        onStatus={() => {}}
        onBudget={() => {}}
        onJobCap={() => {}}
      />,
    ),
  );
  expect(text).toContain("Starter budget: $5, host paid $1.5, 2 runs going, 1 stopped");
  expect(text).toContain("Starter budget: no limit, host paid $1.5");
  expect(text).toContain("Set budget");
  expect(text).toContain("No limit");
});

test("the Operator page shows and sets each lab's job cap", async () => {
  const lab = (slug: string, jobCap: number | null) => ({
    slug,
    name: `Lab ${slug}`,
    status: "approved" as const,
    application: null,
    owners: [],
    starterBudgetUsd: null,
    jobCap,
    hostUsedUsd: 0,
    runsGoing: 0,
    runsStopped: 0,
    counts: {
      runs: 0,
      worlds: 0,
      modelCalls: 0,
      lastSaved: null,
      uploads: 0,
      jobsWaiting: 0,
      jobsRunning: 0,
      jobsFailedToday: 0,
    },
  });
  const text = seen(
    await render(
      <OperatorTable
        labs={[lab("p", 10), lab("q", null)]}
        onStatus={() => {}}
        onBudget={() => {}}
        onJobCap={() => {}}
      />,
    ),
  );
  expect(text).toContain("Job cap: 10 waiting");
  expect(text).toContain("Job cap: no limit");
  expect(text).toContain("Set cap");
  expect(text).toContain("No cap");
});

test("Your lab shows the starter budget used, and nothing when there is none", async () => {
  expect(
    seen(await render(<StarterBudget hosting={{ starterBudgetUsd: 5, usedUsd: 0.4 }} />)),
  ).toContain("Starter budget: $0.4 of $5 used");
  expect(
    seen(await render(<StarterBudget hosting={{ starterBudgetUsd: 5, usedUsd: 0.4 }} />)),
  ).toContain("The starter budget is for trying a plan. For a study, add your own key below.");
  expect(
    seen(await render(<StarterBudget hosting={{ starterBudgetUsd: null, usedUsd: 3 }} />)),
  ).not.toContain("Starter budget");
});
