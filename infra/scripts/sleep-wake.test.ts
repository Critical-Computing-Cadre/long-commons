import { describe, expect, it } from "vitest";
import { STAGES } from "../lib/stages.ts";
import { asleepState, type Clients, runAdminTask, stageFrom, type Timing } from "./aws.ts";
import { sleep } from "./sleep.ts";
import { wake } from "./wake.ts";

const staging = STAGES.staging;
const production = STAGES.production;
const SERVICES = ["app", "worker", "runs"];
const ALARMS = [
  "commons-production-health",
  "commons-production-database-storage",
  "commons-production-database-connections",
];

type Answer = (input: Record<string, unknown>) => unknown;

/**
 * Stand-ins for the AWS clients. Each records what it was asked, in order, in `log`, as
 * `<client> <command>`; `out` lines go in the same log, so what was said can be put among them.
 * `answers` gives what a command returns, or throws, by its name.
 */
function fakeAws(answers: Record<string, Answer>) {
  const log: string[] = [];
  const inputs: [string, Record<string, unknown>][] = [];
  const client = (name: string) => ({
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const what = command.constructor.name.replace(/Command$/, "");
      log.push(`${name} ${what}`);
      inputs.push([what, command.input]);
      const answer = answers[what];
      if (!answer) throw new Error(`No answer for ${what}`);
      return answer(command.input);
    },
  });
  const clients = {
    ecs: client("ecs"),
    rds: client("rds"),
    ssm: client("ssm"),
    logs: client("logs"),
    cloudwatch: client("cloudwatch"),
    cloudformation: client("cloudformation"),
  } as unknown as Clients;
  const out = (line: string) => log.push(`out: ${line}`);
  const sent = (what: string) => inputs.filter(([name]) => name === what).map(([, i]) => i);
  return { clients, log, out, sent };
}

/** A clock that only moves when the scripts wait, so nothing sleeps. */
function fakeTime() {
  let now = 0;
  const waits: number[] = [];
  const timing: Timing = {
    now: () => now,
    wait: async (ms) => {
      waits.push(ms);
      now += ms;
    },
  };
  return { timing, waits };
}

const notFound = () => {
  throw Object.assign(new Error("not found"), { name: "ParameterNotFound" });
};

/** The parameters, kept as the scripts set them. `asleep: undefined` is a missing parameter. */
function parameters(stage: string, asleep: string | undefined) {
  const values: Record<string, string | undefined> = {
    [`/commons-${stage}/asleep`]: asleep,
    [`/commons-${stage}/admin-task`]: JSON.stringify({
      subnets: ["subnet-a", "subnet-b"],
      securityGroups: ["sg-1"],
    }),
  };
  const answers = {
    GetParameter: (input: Record<string, unknown>) => {
      const value = values[input.Name as string];
      return value === undefined ? notFound() : { Parameter: { Value: value } };
    },
    PutParameter: (input: Record<string, unknown>) => {
      values[input.Name as string] = input.Value as string;
      return {};
    },
  };
  return { values, answers };
}

const TASK = "arn:aws:ecs:us-east-1:966038456825:task/commons-staging/0123abcd";

/** The admin task: it runs once, stops with `exitCode`, and its log has `lines`. */
function adminTask(exitCode: number | undefined, lines: string[], stoppedReason?: string) {
  let asked = 0;
  return {
    RunTask: () => ({ tasks: [{ taskArn: TASK }] }),
    DescribeTasks: () => {
      asked += 1;
      return asked < 2
        ? { tasks: [{ lastStatus: "RUNNING" }] }
        : { tasks: [{ lastStatus: "STOPPED", stoppedReason, containers: [{ exitCode }] }] };
    },
    GetLogEvents: (input: Record<string, unknown>) =>
      input.nextToken === "f/1"
        ? { events: [], nextForwardToken: "f/1" }
        : { events: lines.map((message) => ({ message })), nextForwardToken: "f/1" },
  };
}

/**
 * The admin task run once for each of `runs`, in order: each stops with its exit code and has its
 * lines, or can't be placed.
 */
function adminTasks(runs: ({ exitCode: number; lines: string[] } | "fails to start")[]) {
  let run = -1;
  const now = () => runs[Math.min(run, runs.length - 1)];
  return {
    RunTask: () => {
      run += 1;
      return now() === "fails to start"
        ? { tasks: [], failures: [{ reason: "RESOURCE:CPU" }] }
        : { tasks: [{ taskArn: TASK }] };
    },
    DescribeTasks: () => {
      const found = now();
      const exitCode = found === "fails to start" ? undefined : found?.exitCode;
      return { tasks: [{ lastStatus: "STOPPED", containers: [{ exitCode }] }] };
    },
    GetLogEvents: (input: Record<string, unknown>) => {
      const found = now();
      const lines = found === "fails to start" || !found ? [] : found.lines;
      return input.nextToken === "f/1"
        ? { events: [], nextForwardToken: "f/1" }
        : { events: lines.map((message) => ({ message })), nextForwardToken: "f/1" };
    },
  };
}

/**
 * The three services, each of which reaches what it was last told after one more look. `desired`
 * holds each one's count by its full name; one not in it runs 1.
 */
function services(desired: Record<string, number> = {}) {
  const looks: Record<string, number> = {};
  return {
    UpdateService: (input: Record<string, unknown>) => {
      desired[input.service as string] = input.desiredCount as number;
      looks[input.service as string] = 0;
      return {};
    },
    DescribeServices: (input: Record<string, unknown>) => ({
      services: (input.services as string[]).map((serviceName) => {
        const count = desired[serviceName] ?? 1;
        looks[serviceName] = (looks[serviceName] ?? 1) + 1;
        return {
          serviceName,
          desiredCount: count,
          runningCount: (looks[serviceName] ?? 2) < 2 ? 1 - count : count,
          deployments: [{}],
        };
      }),
    }),
  };
}

/** The database, which goes through `statuses` one look at a time, staying on the last. */
function database(statuses: string[]) {
  return {
    DescribeDBInstances: () => ({
      DBInstances: [{ DBInstanceStatus: statuses.length > 1 ? statuses.shift() : statuses[0] }],
    }),
    StartDBInstance: () => ({}),
    StopDBInstance: () => ({}),
  };
}

/** The production alarms, whose actions are on unless `on` says not. */
function alarms(on = true) {
  return {
    DisableAlarmActions: () => ({}),
    EnableAlarmActions: () => ({}),
    DescribeAlarms: (input: Record<string, unknown>) => ({
      MetricAlarms: (input.AlarmNames as string[]).map((AlarmName) => ({
        AlarmName,
        ActionsEnabled: on,
      })),
    }),
  };
}

/** The stack, with its Address output. */
const ADDRESS = "d1234abcd.cloudfront.net";
const stack = {
  DescribeStacks: () => ({
    Stacks: [{ Outputs: [{ OutputKey: "Address", OutputValue: ADDRESS }] }],
  }),
};

/**
 * /api/health, answering each of `statuses` in turn and staying on the last. Each ask goes in
 * `log` as `get <url>`.
 */
function health(log: string[], statuses: (number | "unreachable")[] = [200]) {
  return async (url: string) => {
    log.push(`get ${url}`);
    const status = statuses.length > 1 ? statuses.shift() : statuses[0];
    if (status === "unreachable") throw new Error("fetch failed");
    return status ?? 200;
  };
}

function aStage(
  stage: string,
  {
    asleep = "awake" as string | undefined,
    busy = adminTask(0, ["Nothing is going."]) as Record<string, Answer>,
    desired = {} as Record<string, number>,
    alarmsOn = true,
  } = {},
) {
  const params = parameters(stage, asleep);
  const aws = fakeAws({
    ...params.answers,
    ...busy,
    ...services(desired),
    ...database(["stopped", "starting", "available"]),
    ...alarms(alarmsOn),
    ...stack,
  });
  return { ...aws, params: params.values, desired };
}

/** What changes something, in order, with what was said. */
const changes = (log: string[]) =>
  log.filter(
    (line) =>
      !/ (GetParameter|DescribeTasks|GetLogEvents|DescribeServices|DescribeDBInstances|DescribeStacks|DescribeAlarms)$/.test(
        line,
      ),
  );

describe("asleepState", () => {
  it("reads the asleep parameter", async () => {
    for (const state of ["asleep", "waking", "awake"]) {
      const { clients, sent } = aStage("staging", { asleep: state });
      await expect(asleepState(clients, staging)).resolves.toBe(state);
      expect(sent("GetParameter")).toEqual([{ Name: "/commons-staging/asleep" }]);
    }
  });

  it("reads a missing parameter as awake, as on a stage's first deploy", async () => {
    const { clients } = aStage("staging", { asleep: undefined });
    await expect(asleepState(clients, staging)).resolves.toBe("awake");
  });

  it("refuses a value it doesn't know", async () => {
    const { clients } = aStage("staging", { asleep: "dozing" });
    await expect(asleepState(clients, staging)).rejects.toThrow(
      '/commons-staging/asleep holds "dozing"',
    );
  });
});

describe("runAdminTask", () => {
  it("runs the admin task where the parameter says, and gives its exit code and log", async () => {
    const { clients, sent } = aStage("staging", {
      busy: adminTask(11, ["A simulation (lab-1, job-1) is running."]),
    });
    const { timing, waits } = fakeTime();
    await expect(
      runAdminTask(clients, staging, ["hosting", "busy", "--json"], timing),
    ).resolves.toEqual({ exitCode: 11, lines: ["A simulation (lab-1, job-1) is running."] });
    expect(sent("GetParameter")).toEqual([{ Name: "/commons-staging/admin-task" }]);
    expect(sent("RunTask")).toEqual([
      {
        cluster: "commons-staging",
        taskDefinition: "commons-staging-admin",
        launchType: "FARGATE",
        propagateTags: "TASK_DEFINITION",
        networkConfiguration: {
          awsvpcConfiguration: {
            subnets: ["subnet-a", "subnet-b"],
            securityGroups: ["sg-1"],
            assignPublicIp: "ENABLED",
          },
        },
        overrides: {
          containerOverrides: [{ name: "task", command: ["hosting", "busy", "--json"] }],
        },
      },
    ]);
    expect(sent("DescribeTasks")[0]).toEqual({ cluster: "commons-staging", tasks: [TASK] });
    expect(sent("GetLogEvents")[0]).toMatchObject({
      logGroupName: "/commons-staging/admin",
      logStreamName: "admin/task/0123abcd",
      startFromHead: true,
    });
    expect(waits.every((ms) => ms === 10_000)).toBe(true);
  });

  it("throws when the task can't be placed", async () => {
    const { clients } = aStage("staging", {
      busy: {
        ...adminTask(0, []),
        RunTask: () => ({ tasks: [], failures: [{ reason: "RESOURCE:MEMORY" }] }),
      },
    });
    await expect(
      runAdminTask(clients, staging, ["hosting", "busy"], fakeTime().timing),
    ).rejects.toThrow("The admin task didn't start: RESOURCE:MEMORY.");
  });

  it("gives no lines when the task printed nothing, so it has no log stream", async () => {
    const { clients } = aStage("staging", {
      busy: {
        ...adminTask(0, []),
        GetLogEvents: () => {
          throw Object.assign(new Error("The specified log stream does not exist."), {
            name: "ResourceNotFoundException",
          });
        },
      },
    });
    await expect(
      runAdminTask(clients, staging, ["hosting", "busy"], fakeTime().timing),
    ).resolves.toEqual({ exitCode: 0, lines: [] });
  });

  it("reads the log again every 5 seconds, for up to 30, while it's empty", async () => {
    let reads = 0;
    const { clients } = aStage("staging", {
      busy: {
        ...adminTask(10, []),
        GetLogEvents: (input: Record<string, unknown>) => {
          if (input.nextToken) return { events: [], nextForwardToken: "f/1" };
          reads += 1;
          if (reads === 1) {
            throw Object.assign(new Error("The specified log stream does not exist."), {
              name: "ResourceNotFoundException",
            });
          }
          const events = reads < 3 ? [] : [{ message: "Launched run alpha (lab-1) is running." }];
          return { events, nextForwardToken: "f/1" };
        },
      },
    });
    const { timing, waits } = fakeTime();
    await expect(runAdminTask(clients, staging, ["hosting", "busy"], timing)).resolves.toEqual({
      exitCode: 10,
      lines: ["Launched run alpha (lab-1) is running."],
    });
    expect(reads).toBe(3);
    expect(waits.filter((ms) => ms === 5_000)).toHaveLength(2);
  });

  it("gives up on an empty log after 30 seconds", async () => {
    const { clients } = aStage("staging", {
      busy: { ...adminTask(0, []), GetLogEvents: () => ({ events: [], nextForwardToken: "f/1" }) },
    });
    const { timing, waits } = fakeTime();
    await expect(runAdminTask(clients, staging, ["hosting", "busy"], timing)).resolves.toEqual({
      exitCode: 0,
      lines: [],
    });
    expect(waits.filter((ms) => ms === 5_000)).toHaveLength(6);
  });

  it("throws when the task stops with no exit code", async () => {
    const { clients } = aStage("staging", {
      busy: adminTask(undefined, [], "CannotPullContainerError"),
    });
    await expect(
      runAdminTask(clients, staging, ["hosting", "busy"], fakeTime().timing),
    ).rejects.toThrow("The admin task didn't start: CannotPullContainerError.");
  });

  it("stops waiting after 20 minutes, and says what for", async () => {
    const { clients } = aStage("staging", {
      busy: { ...adminTask(0, []), DescribeTasks: () => ({ tasks: [{ lastStatus: "RUNNING" }] }) },
    });
    const { timing, waits } = fakeTime();
    await expect(runAdminTask(clients, staging, ["hosting", "busy"], timing)).rejects.toThrow(
      "Stopped waiting after 20 minutes for the admin task to finish.",
    );
    expect(waits).toHaveLength(120);
  });
});

describe("sleep", () => {
  const go = (yes = false, answer = false) => {
    const asked: string[] = [];
    return {
      asked,
      options: (out: (line: string) => void) => ({
        yes,
        out,
        ask: async (question: string) => {
          asked.push(question);
          return answer;
        },
        timing: fakeTime().timing,
      }),
    };
  };

  it("refuses while launched runs are going, and changes nothing", async () => {
    const lines = [
      "Launched run alpha (lab-1) is running.",
      "Launched run beta (lab-2) is stopped, waiting for a person.",
    ];
    const { clients, log, out, params } = aStage("staging", { busy: adminTask(10, lines) });
    await expect(sleep(clients, staging, go().options(out))).resolves.toBe(1);
    expect(changes(log)).toEqual([
      "ecs RunTask",
      `out: ${lines[0]}`,
      `out: ${lines[1]}`,
      "out: staging has launched runs going. End them or wait for them, then sleep.",
    ]);
    expect(params["/commons-staging/asleep"]).toBe("awake");
  });

  it("asks before stopping simulations or sweeps, and stops if told not to", async () => {
    const lines = ["A sweep (lab-1, job-9) is running. It's taken again after a wake or a deploy."];
    const { clients, log, out } = aStage("staging", { busy: adminTask(11, lines) });
    const { asked, options } = go(false, false);
    await expect(sleep(clients, staging, options(out))).resolves.toBe(1);
    expect(asked).toEqual([
      "Simulations or sweeps are going. They're taken again after a wake. Sleep anyway?",
    ]);
    expect(changes(log)).toEqual(["ecs RunTask", `out: ${lines[0]}`, "out: Nothing changed."]);
  });

  it("goes on when told to", async () => {
    const { clients, log, out } = aStage("staging", { busy: adminTask(11, []) });
    const { asked, options } = go(false, true);
    await expect(sleep(clients, staging, options(out))).resolves.toBe(0);
    expect(asked).toHaveLength(1);
    expect(log).toContain("rds StopDBInstance");
  });

  it("goes on without asking with --yes", async () => {
    const { clients, log, out } = aStage("staging", { busy: adminTask(11, []) });
    const { asked, options } = go(true);
    await expect(sleep(clients, staging, options(out))).resolves.toBe(0);
    expect(asked).toEqual([]);
    expect(log).toContain("rds StopDBInstance");
  });

  it("stops the app, looks again, then turns off the alarms, stops the rest and the database", async () => {
    const stopped = "Launched run beta (lab-2) is stopped, waiting for a person.";
    const { clients, log, out, sent, params } = aStage("production", {
      busy: adminTask(0, [stopped]),
    });
    await expect(sleep(clients, production, go().options(out))).resolves.toBe(0);
    expect(changes(log)).toEqual([
      "ecs RunTask",
      `out: ${stopped}`,
      "out: Stopping the app, so no run can be launched, then looking again.",
      "ecs UpdateService",
      "ecs RunTask",
      "out: Turning off the alarms' actions.",
      "cloudwatch DisableAlarmActions",
      "out: Stopping the worker and the runs worker.",
      "ecs UpdateService",
      "ecs UpdateService",
      "ssm PutParameter",
      "out: Stopping the database.",
      "rds StopDBInstance",
      "out: production is asleep. Wake it with: pnpm --dir infra wake production",
    ]);
    // It waited for the app to stop before looking again.
    const runs = log.flatMap((line, i) => (line === "ecs RunTask" ? [i] : []));
    const appStopped = log.indexOf("ecs UpdateService");
    expect(log.slice(appStopped, runs[1]).filter((l) => l === "ecs DescribeServices")).toHaveLength(
      2,
    );
    // And for the services to stop before going on.
    const lastLook = log.lastIndexOf("ecs DescribeServices");
    expect(lastLook).toBeGreaterThan(log.lastIndexOf("ecs UpdateService"));
    expect(lastLook).toBeLessThan(log.indexOf("ssm PutParameter"));
    expect(sent("UpdateService")).toEqual(
      SERVICES.map((name) => ({
        cluster: "commons-production",
        service: `commons-production-${name}`,
        desiredCount: 0,
      })),
    );
    expect(sent("DescribeServices")[0]).toEqual({
      cluster: "commons-production",
      services: ["commons-production-app"],
    });
    expect(sent("DescribeServices").at(-1)).toEqual({
      cluster: "commons-production",
      services: SERVICES.map((name) => `commons-production-${name}`),
    });
    expect(sent("DisableAlarmActions")).toEqual([{ AlarmNames: ALARMS }]);
    expect(params["/commons-production/asleep"]).toBe("asleep");
    expect(sent("StopDBInstance")).toEqual([{ DBInstanceIdentifier: "commons-production" }]);
  });

  describe("when a launch got in before the app stopped", () => {
    const simulation =
      "A simulation (lab-1, job-1) is running. It's taken again after a wake or a deploy.";
    const launched = "Launched run alpha (lab-1) is running.";

    /** What it changed, each the app's: what it was set to. Nothing else may change. */
    const onlyTheApp = (sent: (what: string) => Record<string, unknown>[], log: string[]) => {
      expect(sent("UpdateService")).toEqual([
        { cluster: "commons-production", service: "commons-production-app", desiredCount: 0 },
        { cluster: "commons-production", service: "commons-production-app", desiredCount: 1 },
      ]);
      expect(log.some((line) => line.startsWith("cloudwatch"))).toBe(false);
      expect(log.some((line) => / (PutParameter|StopDBInstance)$/.test(line))).toBe(false);
    };

    it("starts the app again and changes nothing else, when the second look finds a launched run", async () => {
      const { clients, log, out, sent, params } = aStage("production", {
        busy: adminTasks([
          { exitCode: 11, lines: [simulation] },
          { exitCode: 10, lines: [launched] },
        ]),
      });
      const { asked, options } = go(false, true);
      await expect(sleep(clients, production, options(out))).resolves.toBe(1);
      expect(asked).toHaveLength(1);
      expect(changes(log)).toEqual([
        "ecs RunTask",
        `out: ${simulation}`,
        "out: Stopping the app, so no run can be launched, then looking again.",
        "ecs UpdateService",
        "ecs RunTask",
        `out: ${launched}`,
        "out: A launched run started before the app stopped. Starting the app again.",
        "ecs UpdateService",
        "out: The app is running again, and nothing else changed. production stays awake.",
      ]);
      onlyTheApp(sent, log);
      // It waited for the app to be running again before saying so.
      expect(log.lastIndexOf("ecs DescribeServices")).toBeGreaterThan(
        log.lastIndexOf("ecs UpdateService"),
      );
      expect(params["/commons-production/asleep"]).toBe("awake");
    });

    it("starts the app again and changes nothing else, when the second look fails", async () => {
      const { clients, log, out, sent } = aStage("production", {
        busy: adminTasks([{ exitCode: 0, lines: [] }, "fails to start"]),
      });
      await expect(sleep(clients, production, go(true).options(out))).resolves.toBe(1);
      expect(changes(log).slice(-4)).toEqual([
        "out: The admin task didn't start: RESOURCE:CPU.",
        "out: So production may not be idle. Starting the app again.",
        "ecs UpdateService",
        "out: The app is running again, and nothing else changed. production stays awake.",
      ]);
      onlyTheApp(sent, log);
    });

    it("starts the app again and changes nothing else, when the second look exits another code", async () => {
      const { clients, log, out, sent } = aStage("production", {
        busy: adminTasks([
          { exitCode: 0, lines: [] },
          { exitCode: 3, lines: ["Couldn't reach the database."] },
        ]),
      });
      await expect(sleep(clients, production, go(true).options(out))).resolves.toBe(1);
      expect(changes(log).slice(-4)).toEqual([
        "out: Couldn't reach the database.",
        "out: `hosting busy` exited 3, so production may not be idle. Starting the app again.",
        "ecs UpdateService",
        "out: The app is running again, and nothing else changed. production stays awake.",
      ]);
      onlyTheApp(sent, log);
    });

    it("says how to start the app if it can't", async () => {
      const { clients, log, out } = fakeAws({
        ...parameters("staging", "awake").answers,
        ...adminTasks([
          { exitCode: 0, lines: [] },
          { exitCode: 10, lines: [launched] },
        ]),
        ...services(),
        UpdateService: (input: Record<string, unknown>) => {
          if (input.desiredCount === 1) throw new Error("Service is draining.");
          return {};
        },
      });
      await expect(sleep(clients, staging, go(true).options(out))).resolves.toBe(1);
      expect(log.slice(-2)).toEqual([
        "out: Service is draining.",
        "out: The app may still be stopped. Start it with: pnpm --dir infra wake staging",
      ]);
    });
  });

  it("leaves out the alarms on staging, which has none", async () => {
    const { clients, log, out } = aStage("staging");
    await expect(sleep(clients, staging, go().options(out))).resolves.toBe(0);
    expect(log.some((line) => line.startsWith("cloudwatch"))).toBe(false);
    expect(log).toContain("rds StopDBInstance");
  });

  it("stops with the error, changing nothing, when busy exits with another code", async () => {
    const { clients, log, out } = aStage("staging", {
      busy: adminTask(3, ["Couldn't reach the database."]),
    });
    await expect(sleep(clients, staging, go(true).options(out))).resolves.toBe(1);
    expect(changes(log)).toEqual([
      "ecs RunTask",
      "out: Couldn't reach the database.",
      "out: `hosting busy` exited 3, so staging may not be idle. Nothing changed.",
    ]);
  });

  it("stops with the error, changing nothing, when busy doesn't start", async () => {
    const { clients, log, out } = aStage("staging", {
      busy: { ...adminTask(0, []), RunTask: () => ({ tasks: [], failures: [{ reason: "nope" }] }) },
    });
    await expect(sleep(clients, staging, go(true).options(out))).resolves.toBe(1);
    expect(changes(log)).toEqual([
      "ecs RunTask",
      "out: The admin task didn't start: nope. Nothing changed.",
    ]);
  });

  it("does nothing on a stage that's asleep already, and says so", async () => {
    const { clients, log, out } = aStage("staging", { asleep: "asleep" });
    await expect(sleep(clients, staging, go(true).options(out))).resolves.toBe(0);
    expect(log).toEqual([
      "ssm GetParameter",
      "rds DescribeDBInstances",
      "out: staging is asleep already.",
    ]);
  });

  it("finishes a sleep whose database didn't stop, when run again", async () => {
    let stops = 0;
    const params = parameters("staging", "awake");
    const { clients, log, out, sent } = fakeAws({
      ...params.answers,
      ...adminTask(0, []),
      ...services(),
      ...database(["available"]),
      StopDBInstance: () => {
        stops += 1;
        if (stops === 1) {
          throw Object.assign(new Error("Instance is backing up."), {
            name: "InvalidDBInstanceStateFault",
          });
        }
        return {};
      },
    });
    await expect(sleep(clients, staging, go().options(out))).resolves.toBe(1);
    expect(log.slice(-2)).toEqual([
      "out: Instance is backing up.",
      "out: staging is part way asleep. Run sleep again to finish.",
    ]);
    expect(params.values["/commons-staging/asleep"]).toBe("asleep");

    log.length = 0;
    await expect(sleep(clients, staging, go().options(out))).resolves.toBe(0);
    expect(changes(log)).toEqual([
      "out: staging is asleep, but its database is available.",
      "out: Stopping the database.",
      "rds StopDBInstance",
      "out: staging is asleep. Wake it with: pnpm --dir infra wake staging",
    ]);
    expect(sent("StopDBInstance")).toHaveLength(2);
  });

  it("waits for an asleep stage's starting database before stopping it", async () => {
    const { clients, log, out } = fakeAws({
      ...parameters("staging", "asleep").answers,
      ...database(["starting", "starting", "available"]),
    });
    await expect(sleep(clients, staging, go().options(out))).resolves.toBe(0);
    expect(log.filter((l) => l === "rds DescribeDBInstances")).toHaveLength(3);
    expect(log.indexOf("rds StopDBInstance")).toBe(log.lastIndexOf("rds DescribeDBInstances") + 2);
  });

  it("stops with a line naming what it waited for, if the services don't stop", async () => {
    const { clients, log, out } = fakeAws({
      ...parameters("staging", "awake").answers,
      ...adminTask(0, []),
      ...services(),
      DescribeServices: (input: Record<string, unknown>) => ({
        services: (input.services as string[]).map((n) => ({
          serviceName: n,
          desiredCount: 0,
          runningCount: n.endsWith("-app") ? 0 : 1,
        })),
      }),
      ...database(["available"]),
    });
    await expect(sleep(clients, staging, go().options(out))).resolves.toBe(1);
    expect(log.slice(-2)).toEqual([
      "out: Stopped waiting after 20 minutes for the app, the worker and the runs worker to stop.",
      "out: staging is part way asleep. Run sleep again to finish.",
    ]);
    expect(log).not.toContain("rds StopDBInstance");
  });
});

describe("wake", () => {
  const HEALTH = `get https://${ADDRESS}/api/health`;

  it("sets waking, starts the database, the services, checks health, the alarms, sets awake", async () => {
    const { clients, log, out, sent, params } = aStage("production", { asleep: "asleep" });
    await expect(wake(clients, production, out, fakeTime().timing, health(log))).resolves.toBe(0);
    expect(changes(log)).toEqual([
      "ssm PutParameter",
      "out: Starting the database. This takes a few minutes.",
      "rds StartDBInstance",
      "out: Starting the app, the worker and the runs worker.",
      "ecs UpdateService",
      "ecs UpdateService",
      "ecs UpdateService",
      HEALTH,
      "out: Turning on the alarms' actions.",
      "cloudwatch EnableAlarmActions",
      "ssm PutParameter",
      "out: production is awake.",
    ]);
    expect(sent("PutParameter")).toEqual([
      { Name: "/commons-production/asleep", Value: "waking", Type: "String", Overwrite: true },
      { Name: "/commons-production/asleep", Value: "awake", Type: "String", Overwrite: true },
    ]);
    expect(params["/commons-production/asleep"]).toBe("awake");
    expect(sent("StartDBInstance")).toEqual([{ DBInstanceIdentifier: "commons-production" }]);
    // It waited until the database was available before starting the services.
    const looks = log.filter((line) => line === "rds DescribeDBInstances");
    expect(looks).toHaveLength(3);
    expect(log.lastIndexOf("rds DescribeDBInstances")).toBeLessThan(
      log.indexOf("ecs UpdateService"),
    );
    // And until the services were stable before asking for the address and its health.
    expect(log.lastIndexOf("ecs DescribeServices")).toBeLessThan(
      log.indexOf("cloudformation DescribeStacks"),
    );
    expect(sent("DescribeStacks")).toEqual([{ StackName: "commons-production" }]);
    expect(sent("UpdateService").map((each) => each.desiredCount)).toEqual([1, 1, 1]);
    expect(sent("EnableAlarmActions")).toEqual([{ AlarmNames: ALARMS }]);
  });

  it("leaves out the alarms on staging", async () => {
    const { clients, log, out } = aStage("staging", { asleep: "asleep" });
    await expect(wake(clients, staging, out, fakeTime().timing, health(log))).resolves.toBe(0);
    expect(log.some((line) => line.startsWith("cloudwatch"))).toBe(false);
    expect(log.at(-1)).toBe("out: staging is awake.");
  });

  it("asks /api/health every 10 seconds until it answers 200", async () => {
    const { clients, log, out } = aStage("staging", { asleep: "asleep" });
    const { timing, waits } = fakeTime();
    const get = health(log, ["unreachable", 503, 200]);
    await expect(wake(clients, staging, out, timing, get)).resolves.toBe(0);
    const asks = log.flatMap((line, i) => (line === HEALTH ? [i] : []));
    expect(asks).toHaveLength(3);
    expect(waits.slice(-2)).toEqual([10_000, 10_000]);
    expect(log.at(-1)).toBe("out: staging is awake.");
  });

  it("stays waking, and says so, when /api/health never answers 200", async () => {
    const { clients, log, out, params } = aStage("production", { asleep: "asleep" });
    const get = health(log, [503]);
    await expect(wake(clients, production, out, fakeTime().timing, get)).resolves.toBe(1);
    expect(log.slice(-2)).toEqual([
      `out: Stopped waiting after 20 minutes for https://${ADDRESS}/api/health to answer.`,
      "out: production is part way awake. Run wake again to finish.",
    ]);
    expect(log).not.toContain("out: production is awake.");
    expect(params["/commons-production/asleep"]).toBe("waking");
  });

  it("finishes a wake that stopped part way, without starting a database that's running", async () => {
    const { clients, log, out } = fakeAws({
      ...parameters("staging", "waking").answers,
      ...services(),
      ...database(["available"]),
      ...stack,
    });
    await expect(wake(clients, staging, out, fakeTime().timing, health(log))).resolves.toBe(0);
    expect(log).not.toContain("rds StartDBInstance");
    expect(log.at(-1)).toBe("out: staging is awake.");
  });

  it("waits for a database that's still stopping before starting it", async () => {
    const { clients, log, out } = fakeAws({
      ...parameters("staging", "asleep").answers,
      ...services(),
      ...database(["stopping", "stopped", "starting", "available"]),
      ...stack,
    });
    await expect(wake(clients, staging, out, fakeTime().timing, health(log))).resolves.toBe(0);
    const starts = log.indexOf("rds StartDBInstance");
    expect(log.slice(0, starts).filter((l) => l === "rds DescribeDBInstances")).toHaveLength(2);
  });

  it("does nothing on a stage that's awake already, and says so", async () => {
    const { clients, log, out } = aStage("staging", { asleep: "awake" });
    await expect(wake(clients, staging, out, fakeTime().timing, health(log))).resolves.toBe(0);
    expect(log).toEqual([
      "ssm GetParameter",
      "ecs DescribeServices",
      "out: staging is awake already.",
    ]);
  });

  it("looks at production's alarms too before saying it's awake already", async () => {
    const { clients, log, out, sent } = aStage("production", { asleep: "awake" });
    await expect(wake(clients, production, out, fakeTime().timing, health(log))).resolves.toBe(0);
    expect(log).toEqual([
      "ssm GetParameter",
      "ecs DescribeServices",
      "cloudwatch DescribeAlarms",
      "out: production is awake already.",
    ]);
    expect(sent("DescribeAlarms")).toEqual([{ AlarmNames: ALARMS }]);
  });

  it("finishes waking a stage marked awake whose app a sleep left stopped", async () => {
    const params = parameters("staging", "awake");
    const { clients, log, out, sent } = fakeAws({
      ...params.answers,
      ...services({ "commons-staging-app": 0 }),
      ...database(["available"]),
      ...stack,
    });
    await expect(wake(clients, staging, out, fakeTime().timing, health(log))).resolves.toBe(0);
    expect(changes(log)).toEqual([
      "out: staging is marked awake, but the app is stopped. Finishing the wake.",
      "ssm PutParameter",
      "out: Starting the database. This takes a few minutes.",
      "out: Starting the app, the worker and the runs worker.",
      "ecs UpdateService",
      "ecs UpdateService",
      "ecs UpdateService",
      HEALTH,
      "ssm PutParameter",
      "out: staging is awake.",
    ]);
    expect(sent("UpdateService").map((each) => each.desiredCount)).toEqual([1, 1, 1]);
    expect(params.values["/commons-staging/asleep"]).toBe("awake");
  });

  it("finishes waking production when its alarms' actions are off", async () => {
    const { clients, log, out, sent } = aStage("production", { asleep: "awake", alarmsOn: false });
    await expect(wake(clients, production, out, fakeTime().timing, health(log))).resolves.toBe(0);
    expect(log).toContain(
      "out: production is marked awake, but the alarms' actions are off. Finishing the wake.",
    );
    expect(sent("EnableAlarmActions")).toEqual([{ AlarmNames: ALARMS }]);
    expect(log.at(-1)).toBe("out: production is awake.");
  });

  it("stops with a line naming what it waited for, and stays waking", async () => {
    const params = parameters("staging", "asleep");
    const { clients, log, out } = fakeAws({
      ...params.answers,
      ...services(),
      ...database(["starting"]),
    });
    await expect(wake(clients, staging, out, fakeTime().timing, health(log))).resolves.toBe(1);
    expect(log.slice(-2)).toEqual([
      "out: Stopped waiting after 20 minutes for the database to be available.",
      "out: staging is part way awake. Run wake again to finish.",
    ]);
    expect(params.values["/commons-staging/asleep"]).toBe("waking");
    expect(log).not.toContain("ecs UpdateService");
  });
});

describe("the command line", () => {
  it("takes a stage by name", () => {
    expect(stageFrom("production")).toBe(production);
  });

  it("refuses a stage it doesn't know", () => {
    expect(() => stageFrom("prod")).toThrow(`There's no stage called "prod".`);
    expect(() => stageFrom(undefined)).toThrow("Say which stage");
  });
});
