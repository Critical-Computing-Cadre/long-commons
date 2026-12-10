// `pnpm --dir infra wake <stage>`: starts a sleeping stage's database and services again.
import { DescribeDBInstancesCommand, StartDBInstanceCommand } from "@aws-sdk/client-rds";
import type { Stage } from "../lib/stages.ts";
import {
  alarmNames,
  asleepState,
  type Clients,
  clientsFor,
  prefixOf,
  REAL_TIMING,
  SERVICES_SAID,
  setAlarmActions,
  setAsleepState,
  setServices,
  stageFrom,
  type Timing,
  waitFor,
  waitForServices,
} from "./aws.ts";

export async function wake(
  c: Clients,
  stage: Stage,
  out: (line: string) => void,
  timing: Timing = REAL_TIMING,
): Promise<number> {
  const name = stage.name;
  if ((await asleepState(c, stage)) === "awake") {
    out(`${name} is awake already.`);
    return 0;
  }
  try {
    // First, so the function that stops a sleeping database leaves this start alone.
    await setAsleepState(c, stage, "waking");
    out("Starting the database. This takes a few minutes.");
    await startDatabase(c, stage, timing);
    out(`Starting ${SERVICES_SAID}.`);
    await setServices(c, stage, 1);
    await waitForServices(c, stage, 1, `${SERVICES_SAID} to be running`, timing);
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
    process.exitCode = await wake(clientsFor(stage), stage, (line) => console.log(line));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
