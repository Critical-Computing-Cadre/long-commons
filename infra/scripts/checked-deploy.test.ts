import { describe, expect, it } from "vitest";
import type { Stage } from "../lib/stages.ts";
import type { Clients, Timing } from "./aws.ts";
import { checkedDeploy } from "./checked-deploy.ts";

const TASK = "arn:aws:ecs:us-east-1:966038456825:task/commons-staging/0123abcd";
const RUN_LINES = ["Launched run 7 (Seahaven, world 2) is running."];

/** A clock that only moves when the script waits, so nothing sleeps. */
const timing: Timing = (() => {
  let now = 0;
  return {
    now: () => now,
    wait: async (ms: number) => {
      now += ms;
    },
  };
})();

/**
 * Stand-ins for the AWS clients: the stage is `asleep`, and `hosting busy` exits `busy`, or can't
 * be placed.
 */
function fakeAws(asleep: string, busy: number | "fails to start") {
  const answers: Record<string, (input: Record<string, unknown>) => unknown> = {
    GetParameter: (input) => ({
      Parameter: {
        Value: String(input.Name).endsWith("/asleep")
          ? asleep
          : JSON.stringify({ subnets: ["subnet-a"], securityGroups: [] }),
      },
    }),
    RunTask: () =>
      busy === "fails to start"
        ? { tasks: [], failures: [{ reason: "RESOURCE:CPU" }] }
        : { tasks: [{ taskArn: TASK }] },
    DescribeTasks: () => ({ tasks: [{ lastStatus: "STOPPED", containers: [{ exitCode: busy }] }] }),
    GetLogEvents: (input) =>
      input.nextToken
        ? { events: [], nextForwardToken: "f/1" }
        : { events: RUN_LINES.map((message) => ({ message })), nextForwardToken: "f/1" },
  };
  const client = {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const what = command.constructor.name.replace(/Command$/, "");
      const answer = answers[what];
      if (!answer) throw new Error(`No answer for ${what}`);
      return answer(command.input);
    },
  };
  return {
    ecs: client,
    rds: client,
    ssm: client,
    logs: client,
    cloudwatch: client,
  } as unknown as Clients;
}

/** Runs it with `args`, against a stage that's `asleep` and whose busy check exits `busy`. */
async function run(args: string[], asleep: string, busy: number | "fails to start", cdkExits = 0) {
  const printed: string[] = [];
  const cdk: string[][] = [];
  const stages: string[] = [];
  const code = await checkedDeploy(args, {
    clientsFor: (stage: Stage) => {
      stages.push(stage.name);
      return fakeAws(asleep, busy);
    },
    print: (line) => printed.push(line),
    runCdk: async (cdkArgs) => {
      cdk.push(cdkArgs);
      return cdkExits;
    },
    timing,
  });
  return { code, printed, cdk, stages };
}

describe("a deploy by hand", () => {
  it("deploys when nothing holds it, with cdk's own arguments after --", async () => {
    const done = await run(["staging", "--", "--require-approval", "never"], "awake", 0);
    expect(done.code).toBe(0);
    expect(done.stages).toEqual(["staging"]);
    expect(done.printed.at(-1)).toBe("deploy: no launched runs are going.");
    expect(done.cdk).toEqual([
      ["deploy", "--no-lookups", "-c", "stage=staging", "--require-approval", "never"],
    ]);
  });

  it("deploys with only simulations or sweeps going", async () => {
    const done = await run(["production"], "awake", 11);
    expect(done.code).toBe(0);
    expect(done.cdk).toEqual([["deploy", "--no-lookups", "-c", "stage=production"]]);
  });

  it("gives cdk's exit code when cdk fails", async () => {
    expect((await run(["staging"], "awake", 0, 2)).code).toBe(2);
  });

  it("refuses, deploying nothing, while launched runs are going", async () => {
    const done = await run(["staging"], "awake", 10);
    expect(done.code).toBe(1);
    expect(done.cdk).toEqual([]);
    expect(done.printed).toEqual([
      ...RUN_LINES,
      "held: launched runs are going. Re-run this deploy when they've ended.",
      "Nothing was deployed.",
    ]);
  });

  it("deploys with launched runs going when told to with --even-with-runs", async () => {
    const done = await run(["staging", "--even-with-runs"], "awake", 10);
    expect(done.code).toBe(0);
    expect(done.printed[0]).toBe("Deploying with launched runs going, as asked.");
    expect(done.cdk).toEqual([["deploy", "--no-lookups", "-c", "stage=staging"]]);
  });

  it("refuses, deploying nothing, an asleep stage", async () => {
    const done = await run(["staging"], "asleep", 0);
    expect(done.code).toBe(1);
    expect(done.cdk).toEqual([]);
    expect(done.printed).toEqual([
      "skipped: staging is asleep. Wake it, then re-run this deploy.",
      "Nothing was deployed.",
    ]);
  });

  it("refuses, deploying nothing, a stage that's waking", async () => {
    const done = await run(["staging"], "waking", 0);
    expect(done.code).toBe(1);
    expect(done.cdk).toEqual([]);
  });

  it.each([
    [1, "`hosting busy` exited 1, so staging may not be idle. Not deploying."],
    ["fails to start" as const, "The admin task didn't start: RESOURCE:CPU."],
  ])("deploys nothing when it can't tell (busy %s)", async (busy, said) => {
    const done = await run(["staging", "--even-with-runs"], "awake", busy);
    expect(done.code).toBe(1);
    expect(done.cdk).toEqual([]);
    expect(done.printed).toContain(said);
    expect(done.printed.at(-1)).toBe("Nothing was deployed.");
  });

  it("refuses a stage it doesn't know, and arguments before -- that aren't its own", async () => {
    const unknown = await run(["prod"], "awake", 0);
    expect(unknown.code).toBe(1);
    expect(unknown.printed[0]).toContain(`There's no stage called "prod".`);
    const stray = await run(["staging", "--require-approval", "never"], "awake", 0);
    expect(stray.code).toBe(1);
    expect(stray.printed[0]).toBe(
      "checked-deploy doesn't know --require-approval. Put cdk's own arguments after --.",
    );
    expect([...unknown.cdk, ...stray.cdk]).toEqual([]);
  });
});
