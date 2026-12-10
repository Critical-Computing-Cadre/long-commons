// `pnpm --dir infra sleep <stage> [--yes]`: stops a stage's services and database, so it costs
// little. It never sleeps a stage with launched runs going: people are in those worlds.
import { createInterface } from "node:readline/promises";
import { DescribeDBInstancesCommand, StopDBInstanceCommand } from "@aws-sdk/client-rds";
import type { Stage } from "../lib/stages.ts";
import {
  alarmNames,
  asleepState,
  type Clients,
  clientsFor,
  prefixOf,
  REAL_TIMING,
  runAdminTask,
  SERVICES_SAID,
  setAlarmActions,
  setAsleepState,
  setServices,
  stageFrom,
  type Timing,
  waitFor,
  waitForServices,
} from "./aws.ts";

/** `hosting busy`'s exit codes (see packages/commons/src/hosting/busy.ts). */
const IDLE = 0;
const LAUNCHED_RUNS = 10;
const ONLY_SIMULATIONS = 11;

export async function sleep(
  c: Clients,
  stage: Stage,
  opts: {
    yes: boolean;
    ask: (q: string) => Promise<boolean>;
    out: (line: string) => void;
    timing?: Timing;
  },
): Promise<number> {
  const { out, timing = REAL_TIMING } = opts;
  const name = stage.name;
  if ((await asleepState(c, stage)) === "asleep") {
    // A sleep that failed at the last step leaves the database running, and the function that
    // stops it again only acts when it starts. So an asleep stage's database is checked here.
    try {
      if (await stopRunningDatabase(c, stage, out, timing)) {
        out(`${name} is asleep. Wake it with: pnpm --dir infra wake ${name}`);
        return 0;
      }
    } catch (error) {
      out((error as Error).message);
      out(`${name} is part way asleep. Run sleep again to finish.`);
      return 1;
    }
    out(`${name} is asleep already.`);
    return 0;
  }

  // What's going. Anything but 0, 10 or 11 is a failure, never taken for idle.
  let busy: { exitCode: number; lines: string[] };
  try {
    busy = await runAdminTask(c, stage, ["hosting", "busy"], timing);
  } catch (error) {
    out(`${(error as Error).message} Nothing changed.`);
    return 1;
  }
  if (busy.exitCode === LAUNCHED_RUNS) {
    for (const line of busy.lines) out(line);
    out(`${name} has launched runs going. End them or wait for them, then sleep.`);
    return 1;
  }
  if (busy.exitCode === ONLY_SIMULATIONS) {
    for (const line of busy.lines) out(line);
    const question =
      "Simulations or sweeps are going. They're taken again after a wake. Sleep anyway?";
    if (!opts.yes && !(await opts.ask(question))) {
      out("Nothing changed.");
      return 1;
    }
  } else if (busy.exitCode === IDLE) {
    // A launched run stopped for a person doesn't hold a sleep, but whoever sleeps should know.
    for (const line of busy.lines.filter((l) => l.includes("is stopped, waiting for a person."))) {
      out(line);
    }
  } else {
    for (const line of busy.lines) out(line);
    out(`\`hosting busy\` exited ${busy.exitCode}, so ${name} may not be idle. Nothing changed.`);
    return 1;
  }

  // The check above isn't a lock: a lab could launch a run since. So the app stops first, and
  // with it the only way to launch one, and then sleep looks again. The alarms aren't touched
  // until that second look is clear, so going back means starting the app and nothing else.
  out("Stopping the app, so no run can be launched, then looking again.");
  let again: { exitCode: number; lines: string[] };
  try {
    await setServices(c, stage, 0, ["app"]);
    await waitForServices(c, stage, 0, "the app to stop", timing, ["app"]);
  } catch (error) {
    out((error as Error).message);
    return await startAppAgain(c, stage, "Not going on with the app half stopped.", out, timing);
  }
  try {
    again = await runAdminTask(c, stage, ["hosting", "busy"], timing);
  } catch (error) {
    out((error as Error).message);
    return await startAppAgain(c, stage, `So ${name} may not be idle.`, out, timing);
  }
  if (again.exitCode === LAUNCHED_RUNS) {
    for (const line of again.lines) out(line);
    return await startAppAgain(
      c,
      stage,
      "A launched run started before the app stopped.",
      out,
      timing,
    );
  }
  if (again.exitCode !== IDLE && again.exitCode !== ONLY_SIMULATIONS) {
    for (const line of again.lines) out(line);
    return await startAppAgain(
      c,
      stage,
      `\`hosting busy\` exited ${again.exitCode}, so ${name} may not be idle.`,
      out,
      timing,
    );
  }

  try {
    // The alarms before the rest, so the services stopping doesn't page anyone.
    if (alarmNames(stage).length > 0) out("Turning off the alarms' actions.");
    await setAlarmActions(c, stage, false);
    out("Stopping the worker and the runs worker.");
    await setServices(c, stage, 0, ["worker", "runs"]);
    await waitForServices(c, stage, 0, `${SERVICES_SAID} to stop`, timing);
    await setAsleepState(c, stage, "asleep");
    out("Stopping the database.");
    await c.rds.send(new StopDBInstanceCommand({ DBInstanceIdentifier: prefixOf(stage) }));
  } catch (error) {
    out((error as Error).message);
    out(`${name} is part way asleep. Run sleep again to finish.`);
    return 1;
  }
  out(`${name} is asleep. Wake it with: pnpm --dir infra wake ${name}`);
  return 0;
}

/**
 * After sleep's second look found something going, or couldn't tell: starts the app again, the
 * only thing sleep had changed, and gives 1.
 */
async function startAppAgain(
  c: Clients,
  stage: Stage,
  why: string,
  out: (line: string) => void,
  timing: Timing,
): Promise<number> {
  out(`${why} Starting the app again.`);
  try {
    await setServices(c, stage, 1, ["app"]);
    await waitForServices(c, stage, 1, "the app to be running", timing, ["app"]);
  } catch (error) {
    out((error as Error).message);
    out(`The app may still be stopped. Start it with: pnpm --dir infra wake ${stage.name}`);
    return 1;
  }
  out(`The app is running again, and nothing else changed. ${stage.name} stays awake.`);
  return 1;
}

/**
 * Stops an asleep stage's database if it's running, or starting (waiting until it can be stopped).
 * Says whether it stopped it.
 */
async function stopRunningDatabase(
  c: Clients,
  stage: Stage,
  out: (line: string) => void,
  timing: Timing,
): Promise<boolean> {
  const DBInstanceIdentifier = prefixOf(stage);
  const status = async () =>
    (await c.rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier }))).DBInstances?.[0]
      ?.DBInstanceStatus;
  const now = await status();
  if (now !== "available" && now !== "starting") return false;
  out(`${stage.name} is asleep, but its database is ${now}.`);
  if (now === "starting") {
    await waitFor(
      "the database to be available, to stop it",
      async () => ((await status()) === "available" ? true : undefined),
      timing,
    );
  }
  out("Stopping the database.");
  await c.rds.send(new StopDBInstanceCommand({ DBInstanceIdentifier }));
  return true;
}

/** Asks a yes or no question on the terminal. */
async function askTerminal(question: string): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question(`${question} (y/n) `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    terminal.close();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  try {
    const stage = stageFrom(args.find((arg) => !arg.startsWith("--")));
    process.exitCode = await sleep(clientsFor(stage), stage, {
      yes: args.includes("--yes"),
      ask: askTerminal,
      out: (line) => console.log(line),
    });
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
