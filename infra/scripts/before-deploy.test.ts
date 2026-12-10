import { describe, expect, it } from "vitest";
import { STAGES } from "../lib/stages.ts";
import type { Clients, Timing } from "./aws.ts";
import { beforeDeploy } from "./before-deploy.ts";

const staging = STAGES.staging;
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
 * Stand-ins for the AWS clients. `asleep: undefined` is a missing parameter. `busy` is what
 * `hosting busy` exits with, or "fails to start" when ECS can't place the task.
 * `asked` lists each command sent, by name.
 */
function fakeAws(asleep: string | undefined, busy: number | "fails to start") {
  const asked: string[] = [];
  const values: Record<string, string | undefined> = {
    "/commons-staging/asleep": asleep,
    "/commons-staging/admin-task": JSON.stringify({ subnets: ["subnet-a"], securityGroups: [] }),
  };
  const answers: Record<string, (input: Record<string, unknown>) => unknown> = {
    GetParameter: (input) => {
      const value = values[input.Name as string];
      if (value === undefined) {
        throw Object.assign(new Error("not found"), { name: "ParameterNotFound" });
      }
      return { Parameter: { Value: value } };
    },
    RunTask: () =>
      busy === "fails to start"
        ? { tasks: [], failures: [{ reason: "RESOURCE:CPU" }] }
        : { tasks: [{ taskArn: TASK }] },
    DescribeTasks: () => ({
      tasks: [{ lastStatus: "STOPPED", containers: [{ exitCode: busy }] }],
    }),
    GetLogEvents: (input) =>
      input.nextToken
        ? { events: [], nextForwardToken: "f/1" }
        : { events: RUN_LINES.map((message) => ({ message })), nextForwardToken: "f/1" },
  };
  const client = {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const what = command.constructor.name.replace(/Command$/, "");
      asked.push(what);
      const answer = answers[what];
      if (!answer) throw new Error(`No answer for ${what}`);
      return answer(command.input);
    },
  };
  const clients = { ecs: client, rds: client, ssm: client, logs: client, cloudwatch: client };
  return { clients: clients as unknown as Clients, asked };
}

const check = (aws: ReturnType<typeof fakeAws>, evenWithRuns = false) =>
  beforeDeploy(aws.clients, staging, { evenWithRuns, timing });

describe("before a deploy", () => {
  it("skips an asleep stage, without running the admin task", async () => {
    const aws = fakeAws("asleep", 0);
    expect(await check(aws)).toEqual({
      verdict: "skipped",
      lines: ["skipped: staging is asleep. Wake it, then re-run this deploy."],
    });
    expect(aws.asked).not.toContain("RunTask");
  });

  it("skips a stage that's waking, without running the admin task", async () => {
    const aws = fakeAws("waking", 0);
    const result = await check(aws);
    expect(result.verdict).toBe("skipped");
    expect(result.lines).toEqual([
      "skipped: staging is waking. Re-run this deploy when it's awake.",
    ]);
    expect(aws.asked).not.toContain("RunTask");
  });

  it("reads a missing asleep parameter as awake, and deploys", async () => {
    const aws = fakeAws(undefined, 0);
    expect((await check(aws)).verdict).toBe("deploy");
    expect(aws.asked).toContain("RunTask");
  });

  it("holds a deploy while launched runs are going, and says which", async () => {
    const result = await check(fakeAws("awake", 10));
    expect(result).toEqual({
      verdict: "held",
      lines: [
        ...RUN_LINES,
        "held: launched runs are going. Re-run this deploy when they've ended.",
      ],
    });
  });

  it("deploys with launched runs going when asked to, and says so first", async () => {
    const result = await check(fakeAws("awake", 10), true);
    expect(result.verdict).toBe("deploy");
    expect(result.lines[0]).toBe("Deploying with launched runs going, as asked.");
    expect(result.lines).toContain(RUN_LINES[0]);
  });

  it.each([0, 11])("deploys when `hosting busy` exits %i", async (code) => {
    const result = await check(fakeAws("awake", code));
    expect(result.verdict).toBe("deploy");
    expect(result.lines.at(-1)).toBe("deploy: no launched runs are going.");
  });

  it.each([1, 12])("fails when `hosting busy` exits %i, so nothing is deployed", async (code) => {
    await expect(check(fakeAws("awake", code))).rejects.toThrow(
      `\`hosting busy\` exited ${code}, so staging may not be idle. Not deploying.`,
    );
  });

  it("fails when `hosting busy` exits 1, even when asked to deploy with runs going", async () => {
    await expect(check(fakeAws("awake", 1), true)).rejects.toThrow("Not deploying.");
  });

  it("fails when the admin task doesn't start", async () => {
    await expect(check(fakeAws("awake", "fails to start"))).rejects.toThrow(
      "The admin task didn't start: RESOURCE:CPU.",
    );
  });
});
