// `pnpm --dir infra before-deploy <stage> [--even-with-runs]`: says whether a deploy from GitHub
// should go ahead. A deploy restarts the runs worker, so it waits while people are in launched
// runs. An asleep stage isn't deployed: a deploy would start its services with no database.
//
// It exits 0 whether the deploy goes ahead, is skipped or is held, and says which in GitHub's
// step output `verdict`. It exits 1 when it can't tell.
import { appendFileSync } from "node:fs";
import type { Stage } from "../lib/stages.ts";
import {
  asleepState,
  type Clients,
  clientsFor,
  REAL_TIMING,
  runAdminTask,
  stageFrom,
  type Timing,
} from "./aws.ts";

/** `hosting busy`'s exit codes (see packages/commons/src/hosting/busy.ts). */
const IDLE = 0;
const LAUNCHED_RUNS = 10;
const ONLY_SIMULATIONS = 11;

export type Verdict = "deploy" | "skipped" | "held";

export async function beforeDeploy(
  c: Clients,
  stage: Stage,
  opts: { evenWithRuns: boolean; timing?: Timing },
): Promise<{ verdict: Verdict; lines: string[] }> {
  const name = stage.name;
  const state = await asleepState(c, stage);
  if (state === "asleep") {
    return {
      verdict: "skipped",
      lines: [`skipped: ${name} is asleep. Wake it, then re-run this deploy.`],
    };
  }
  // Half woken: wake is still starting the services, and a deploy would race it.
  if (state === "waking") {
    return {
      verdict: "skipped",
      lines: [`skipped: ${name} is waking. Re-run this deploy when it's awake.`],
    };
  }

  // Anything but 0, 10 or 11 is a failure, never taken for idle. So is a task that doesn't start.
  const busy = await runAdminTask(c, stage, ["hosting", "busy"], opts.timing ?? REAL_TIMING);
  if (busy.exitCode === LAUNCHED_RUNS) {
    if (opts.evenWithRuns) {
      return {
        verdict: "deploy",
        lines: ["Deploying with launched runs going, as asked.", ...busy.lines],
      };
    }
    return {
      verdict: "held",
      lines: [
        ...busy.lines,
        "held: launched runs are going. Re-run this deploy when they've ended.",
      ],
    };
  }
  if (busy.exitCode === IDLE || busy.exitCode === ONLY_SIMULATIONS) {
    return { verdict: "deploy", lines: [...busy.lines, "deploy: no launched runs are going."] };
  }
  throw new Error(
    [
      ...busy.lines,
      `\`hosting busy\` exited ${busy.exitCode}, so ${name} may not be idle. Not deploying.`,
    ].join("\n"),
  );
}

/** Writes to a file GitHub Actions names in the environment, when there is one. */
function toGitHub(variable: "GITHUB_OUTPUT" | "GITHUB_STEP_SUMMARY", text: string): void {
  const file = process.env[variable];
  if (file) appendFileSync(file, text);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  try {
    const stage = stageFrom(args.find((arg) => !arg.startsWith("--")));
    const { verdict, lines } = await beforeDeploy(clientsFor(stage), stage, {
      evenWithRuns: args.includes("--even-with-runs"),
    });
    for (const line of lines) console.log(line);
    toGitHub("GITHUB_OUTPUT", `verdict=${verdict}\n`);
    toGitHub("GITHUB_STEP_SUMMARY", `${lines.join("\n\n")}\n`);
  } catch (error) {
    const message = (error as Error).message;
    console.error(message);
    toGitHub("GITHUB_STEP_SUMMARY", `${message.split("\n").join("\n\n")}\n`);
    process.exitCode = 1;
  }
}
