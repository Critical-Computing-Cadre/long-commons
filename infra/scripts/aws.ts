// What sleep, wake and a deploy share: the AWS clients, the stage's state, polling, and running the
// admin task. Everything takes its clients as an argument, so tests can hand in stand-ins.
import { CloudFormationClient, DescribeStacksCommand } from "@aws-sdk/client-cloudformation";
import {
  CloudWatchClient,
  DescribeAlarmsCommand,
  DisableAlarmActionsCommand,
  EnableAlarmActionsCommand,
} from "@aws-sdk/client-cloudwatch";
import {
  CloudWatchLogsClient,
  GetLogEventsCommand,
  type GetLogEventsCommandOutput,
} from "@aws-sdk/client-cloudwatch-logs";
import {
  DescribeServicesCommand,
  DescribeTasksCommand,
  ECSClient,
  RunTaskCommand,
  UpdateServiceCommand,
} from "@aws-sdk/client-ecs";
import { RDSClient } from "@aws-sdk/client-rds";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { STAGES, type Stage } from "../lib/stages.ts";

export type Clients = {
  ecs: ECSClient;
  rds: RDSClient;
  ssm: SSMClient;
  logs: CloudWatchLogsClient;
  cloudwatch: CloudWatchClient;
  cloudformation: CloudFormationClient;
};

/** Clients for the stage's region, using the person's own AWS login. */
export function clientsFor(stage: Stage): Clients {
  const region = stage.region;
  return {
    ecs: new ECSClient({ region }),
    rds: new RDSClient({ region }),
    ssm: new SSMClient({ region }),
    logs: new CloudWatchLogsClient({ region }),
    cloudwatch: new CloudWatchClient({ region }),
    cloudformation: new CloudFormationClient({ region }),
  };
}

/** The stage a command line names. */
export function stageFrom(name: string | undefined): Stage {
  if (!name) {
    throw new Error(`Say which stage: ${Object.keys(STAGES).join(" or ")}.`);
  }
  const stage = Object.hasOwn(STAGES, name) ? STAGES[name as keyof typeof STAGES] : undefined;
  if (!stage) {
    throw new Error(`There's no stage called "${name}". See infra/lib/stages.ts.`);
  }
  return stage;
}

/** How long to wait between asks, and what time it is. Tests hand in a clock that doesn't sleep. */
export type Timing = { wait: (ms: number) => Promise<void>; now: () => number };
export const REAL_TIMING: Timing = {
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};
const POLL_MS = 10_000;
const LIMIT_MS = 20 * 60 * 1000;

/**
 * Asks `check` every 10 seconds until it gives something, for at most 20 minutes. `what` is said
 * when it gives up, as in "Stopped waiting after 20 minutes for <what>."
 */
export async function waitFor<T>(
  what: string,
  check: () => Promise<T | undefined>,
  timing: Timing,
): Promise<T> {
  const until = timing.now() + LIMIT_MS;
  for (;;) {
    const found = await check();
    if (found !== undefined) return found;
    if (timing.now() >= until) {
      throw new Error(`Stopped waiting after 20 minutes for ${what}.`);
    }
    await timing.wait(POLL_MS);
  }
}

export const prefixOf = (stage: Stage) => `commons-${stage.name}`;
export const SERVICES = ["app", "worker", "runs"] as const;
export type Service = (typeof SERVICES)[number];
export const SERVICES_SAID = "the app, the worker and the runs worker";
/** The alarms whose actions sleep turns off. Only production has alarms. */
export const alarmNames = (stage: Stage) =>
  stage.name === "production"
    ? ["health", "database-storage", "database-connections"].map(
        (name) => `${prefixOf(stage)}-${name}`,
      )
    : [];

export type AsleepState = "asleep" | "waking" | "awake";
const STATES: readonly string[] = ["asleep", "waking", "awake"];
const asleepName = (stage: Stage) => `/${prefixOf(stage)}/asleep`;

/** Whether the stage is asleep. A missing parameter (before a stage's first deploy) is awake. */
export async function asleepState(c: Clients, stage: Stage): Promise<AsleepState> {
  let value: string | undefined;
  try {
    const found = await c.ssm.send(new GetParameterCommand({ Name: asleepName(stage) }));
    value = found.Parameter?.Value;
  } catch (error) {
    if ((error as Error).name === "ParameterNotFound") return "awake";
    throw error;
  }
  if (value === undefined || !STATES.includes(value)) {
    throw new Error(
      `${asleepName(stage)} holds "${value}", which isn't asleep, waking or awake. Set it by hand.`,
    );
  }
  return value as AsleepState;
}

export async function setAsleepState(c: Clients, stage: Stage, state: AsleepState): Promise<void> {
  await c.ssm.send(
    new PutParameterCommand({
      Name: asleepName(stage),
      Value: state,
      Type: "String",
      Overwrite: true,
    }),
  );
}

/** Sets each of the services named (all three unless said) to run `count` tasks. */
export async function setServices(
  c: Clients,
  stage: Stage,
  count: number,
  names: readonly Service[] = SERVICES,
): Promise<void> {
  for (const name of names) {
    await c.ecs.send(
      new UpdateServiceCommand({
        cluster: prefixOf(stage),
        service: `${prefixOf(stage)}-${name}`,
        desiredCount: count,
      }),
    );
  }
}

/**
 * Waits until every service named (all three unless said) runs `count` tasks, from one finished
 * deployment. With 0 that's when the last task has stopped.
 */
export async function waitForServices(
  c: Clients,
  stage: Stage,
  count: number,
  what: string,
  timing: Timing,
  names: readonly Service[] = SERVICES,
): Promise<void> {
  await waitFor(
    what,
    async () => {
      const found = await c.ecs.send(
        new DescribeServicesCommand({
          cluster: prefixOf(stage),
          services: names.map((name) => `${prefixOf(stage)}-${name}`),
        }),
      );
      if (found.failures?.length) {
        throw new Error(
          `ECS couldn't find ${found.failures.map((f) => f.arn ?? f.reason).join(", ")}.`,
        );
      }
      const settled = (found.services ?? []).every(
        (s) =>
          s.runningCount === count &&
          (s.pendingCount ?? 0) === 0 &&
          (count === 0 || (s.deployments?.length ?? 0) === 1),
      );
      return found.services?.length === names.length && settled ? true : undefined;
    },
    timing,
  );
}

/** Each service's desired count, by its short name. */
export async function servicesDesired(c: Clients, stage: Stage): Promise<Record<Service, number>> {
  const found = await c.ecs.send(
    new DescribeServicesCommand({
      cluster: prefixOf(stage),
      services: SERVICES.map((name) => `${prefixOf(stage)}-${name}`),
    }),
  );
  if (found.failures?.length) {
    throw new Error(
      `ECS couldn't find ${found.failures.map((f) => f.arn ?? f.reason).join(", ")}.`,
    );
  }
  const counts = {} as Record<Service, number>;
  for (const name of SERVICES) {
    const service = found.services?.find((s) => s.serviceName === `${prefixOf(stage)}-${name}`);
    counts[name] = service?.desiredCount ?? 0;
  }
  return counts;
}

/** Whether every one of the stage's alarms has its actions on. True on staging, which has none. */
export async function alarmActionsOn(c: Clients, stage: Stage): Promise<boolean> {
  const AlarmNames = alarmNames(stage);
  if (AlarmNames.length === 0) return true;
  const found = await c.cloudwatch.send(new DescribeAlarmsCommand({ AlarmNames }));
  const alarms = found.MetricAlarms ?? [];
  return alarms.length === AlarmNames.length && alarms.every((a) => a.ActionsEnabled === true);
}

/** Where the stage is, from its stack's `Address` output, without https://. */
export async function stackAddress(c: Clients, stage: Stage): Promise<string> {
  const found = await c.cloudformation.send(
    new DescribeStacksCommand({ StackName: prefixOf(stage) }),
  );
  const address = found.Stacks?.[0]?.Outputs?.find((o) => o.OutputKey === "Address")?.OutputValue;
  if (!address) throw new Error(`The stack ${prefixOf(stage)} has no Address output.`);
  return address;
}

/** Turns the production alarms' actions on or off. Staging has none, so this asks nothing there. */
export async function setAlarmActions(c: Clients, stage: Stage, on: boolean): Promise<void> {
  const AlarmNames = alarmNames(stage);
  if (AlarmNames.length === 0) return;
  await c.cloudwatch.send(
    on
      ? new EnableAlarmActionsCommand({ AlarmNames })
      : new DisableAlarmActionsCommand({ AlarmNames }),
  );
}

/**
 * Runs the admin task with `command` as its container's command, waits until it stops, and gives
 * its exit code and log lines. It throws if the task can't be placed or stops with no exit code.
 */
export async function runAdminTask(
  c: Clients,
  stage: Stage,
  command: string[],
  timing: Timing = REAL_TIMING,
): Promise<{ exitCode: number; lines: string[] }> {
  const prefix = prefixOf(stage);
  const network = await c.ssm.send(new GetParameterCommand({ Name: `/${prefix}/admin-task` }));
  const { subnets, securityGroups } = JSON.parse(network.Parameter?.Value ?? "{}") as {
    subnets: string[];
    securityGroups: string[];
  };
  const started = await c.ecs.send(
    new RunTaskCommand({
      cluster: prefix,
      taskDefinition: `${prefix}-admin`,
      launchType: "FARGATE",
      // With the stack's tags, so the budget, which counts project=long-commons, counts the task.
      propagateTags: "TASK_DEFINITION",
      networkConfiguration: {
        awsvpcConfiguration: { subnets, securityGroups, assignPublicIp: "ENABLED" },
      },
      overrides: { containerOverrides: [{ name: "task", command }] },
    }),
  );
  const task = started.tasks?.[0]?.taskArn;
  if (!task) {
    const reasons = (started.failures ?? []).map((f) => f.reason ?? f.detail ?? "unknown");
    throw new Error(`The admin task didn't start: ${reasons.join(", ") || "no reason given"}.`);
  }

  const stopped = await waitFor(
    "the admin task to finish",
    async () => {
      const found = await c.ecs.send(new DescribeTasksCommand({ cluster: prefix, tasks: [task] }));
      const now = found.tasks?.[0];
      return now?.lastStatus === "STOPPED" ? now : undefined;
    },
    timing,
  );
  const exitCode = stopped.containers?.[0]?.exitCode;
  if (exitCode === undefined) {
    throw new Error(`The admin task didn't start: ${stopped.stoppedReason ?? "no reason given"}.`);
  }

  // The task's log: awslogs names the stream <prefix>/<container>/<task id>. CloudWatch can be
  // a few seconds behind the task, so an empty log is read again, every 5 seconds for 30.
  const logStreamName = `admin/task/${task.split("/").at(-1)}`;
  const readLog = () => readAdminLog(c, `/${prefix}/admin`, logStreamName);
  let lines = await readLog();
  const until = timing.now() + LOG_LAG_MS;
  while (lines.length === 0 && timing.now() < until) {
    await timing.wait(LOG_POLL_MS);
    lines = await readLog();
  }
  return { exitCode, lines };
}

const LOG_POLL_MS = 5_000;
const LOG_LAG_MS = 30_000;

/** Every line of one admin task's log. A task that printed nothing (yet) has no stream: no lines. */
async function readAdminLog(
  c: Clients,
  logGroupName: string,
  logStreamName: string,
): Promise<string[]> {
  const lines: string[] = [];
  let nextToken: string | undefined;
  for (;;) {
    let page: GetLogEventsCommandOutput;
    try {
      page = await c.logs.send(
        new GetLogEventsCommand({
          logGroupName,
          logStreamName,
          startFromHead: true,
          ...(nextToken ? { nextToken } : {}),
        }),
      );
    } catch (error) {
      if ((error as Error).name === "ResourceNotFoundException") break;
      throw error;
    }
    lines.push(...(page.events ?? []).map((e) => e.message ?? ""));
    if (!page.nextForwardToken || page.nextForwardToken === nextToken) break;
    nextToken = page.nextForwardToken;
  }
  return lines;
}
