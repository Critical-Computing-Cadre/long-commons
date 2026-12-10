// `pnpm --dir infra wake <stage>`: starts a sleeping stage's database and services again.
import { DescribeDBInstancesCommand, StartDBInstanceCommand } from "@aws-sdk/client-rds";
import type { Stage } from "../lib/stages.ts";
import {
  alarmActionsOn,
  alarmNames,
  asleepState,
  type Clients,
  clientsFor,
  prefixOf,
  REAL_TIMING,
  SERVICES_SAID,
  servicesDesired,
  setAlarmActions,
  setAsleepState,
  setServices,
  stackAddress,
  stageFrom,
  type Timing,
  waitFor,
  waitForServices,
} from "./aws.ts";

/** Asks a URL, and gives the status it answered with. It throws if it can't reach it. */
export type GetStatus = (url: string) => Promise<number>;

export async function wake(
  c: Clients,
  stage: Stage,
  out: (line: string) => void,
  timing: Timing,
  getStatus: GetStatus,
): Promise<number> {
  const name = stage.name;
  try {
    if ((await asleepState(c, stage)) === "awake") {
      // A sleep that stopped part way, or that started the app again, can leave a stage marked
      // awake with something still stopped. That's finished as a wake.
      const stopped = Object.entries(await servicesDesired(c, stage))
        .filter(([, count]) => count === 0)
        .map(([service]) => SAID[service as keyof typeof SAID]);
      const alarmsOff = !(await alarmActionsOn(c, stage));
      if (stopped.length === 0 && !alarmsOff) {
        out(`${name} is awake already.`);
        return 0;
      }
      const what = [
        ...(stopped.length > 0
          ? [`${stopped.join(" and ")} ${stopped.length > 1 ? "are" : "is"} stopped`]
          : []),
        ...(alarmsOff ? ["the alarms' actions are off"] : []),
      ];
      out(`${name} is marked awake, but ${what.join(", and ")}. Finishing the wake.`);
    }
  } catch (error) {
    out((error as Error).message);
    return 1;
  }
  try {
    // First, so the function that stops a sleeping database leaves this start alone.
    await setAsleepState(c, stage, "waking");
    out("Starting the database. This takes a few minutes.");
    await startDatabase(c, stage, timing);
    out(`Starting ${SERVICES_SAID}.`);
    await setServices(c, stage, 1);
    await waitForServices(c, stage, 1, `${SERVICES_SAID} to be running`, timing);
    await waitForHealth(c, stage, timing, getStatus);
    if (alarmNames(stage).length > 0) out("Turning on the alarms' actions.");
    await setAlarmActions(c, stage, true);
    await setAsleepState(c, stage, "awake");
  } catch (error) {
    // The stage stays `waking`, so running wake again picks up from here.
    out((error as Error).message);
    out(`${name} is part way awake. Run wake again to finish.`);
    return 1;
  }
  out(`${name} is awake.`);
  return 0;
}

const SAID = { app: "the app", worker: "the worker", runs: "the runs worker" } as const;

/** Asks https://<Address>/api/health every 10 seconds until it answers 200. */
async function waitForHealth(
  c: Clients,
  stage: Stage,
  timing: Timing,
  getStatus: GetStatus,
): Promise<void> {
  const url = `https://${await stackAddress(c, stage)}/api/health`;
  await waitFor(
    `${url} to answer`,
    async () => {
      try {
        return (await getStatus(url)) === 200 ? true : undefined;
      } catch {
        // Not reachable yet, as when CloudFront can't reach the app.
        return undefined;
      }
    },
    timing,
  );
}

/** The status a URL answers with, giving up on one ask after 15 seconds. */
async function fetchStatus(url: string): Promise<number> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  await response.body?.cancel();
  return response.status;
}

/**
 * Starts the database once it's stopped, and waits until it's available. A database still
 * stopping from a sleep is waited for; one already starting or running, from a wake that stopped
 * part way, isn't started again.
 */
async function startDatabase(c: Clients, stage: Stage, timing: Timing): Promise<void> {
  const DBInstanceIdentifier = prefixOf(stage);
  let started = false;
  await waitFor(
    "the database to be available",
    async () => {
      const found = await c.rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier }));
      const status = found.DBInstances?.[0]?.DBInstanceStatus;
      if (status === "available") return true;
      if (status === "stopped" && !started) {
        await c.rds.send(new StartDBInstanceCommand({ DBInstanceIdentifier }));
        started = true;
      }
      return undefined;
    },
    timing,
  );
}

if (import.meta.main) {
  try {
    const stage = stageFrom(process.argv[2]);
    process.exitCode = await wake(
      clientsFor(stage),
      stage,
      (line) => console.log(line),
      REAL_TIMING,
      fetchStatus,
    );
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
