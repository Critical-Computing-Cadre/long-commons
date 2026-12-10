// `pnpm --dir infra before-deploy <stage> [--even-with-runs]`: says whether a deploy from GitHub
// should go ahead. A deploy restarts the runs worker, so it waits while people are in launched
// runs. An asleep stage isn't deployed: a deploy would start its services with no database.
//
// It exits 0 whether the deploy goes ahead, is skipped or is held, and says which in GitHub's
// step output `verdict`. It exits 1 when it can't tell.
import { randomUUID } from "node:crypto";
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

/** What the command line reads from its surroundings, so a test can hand in its own. */
export type Surroundings = {
  env: Record<string, string | undefined>;
  clientsFor: (stage: Stage) => Clients;
  print: (line: string) => void;
  timing?: Timing;
  /** The token that turns the runner's workflow commands off and on again. */
  token?: () => string;
};

/**
 * Runs `before-deploy` with the command line's arguments, and gives the exit code: 0 for every
 * verdict, 1 when it can't tell. The admin task's lines name labs and runs, which researchers
 * choose, so in GitHub Actions they're never read as workflow commands or as Markdown.
 */
export async function beforeDeployCommand(args: string[], s: Surroundings): Promise<number> {
  const inActions = s.env.GITHUB_ACTIONS === "true";
  const write = (variable: "GITHUB_OUTPUT" | "GITHUB_STEP_SUMMARY", text: string) => {
    const file = s.env[variable];
    if (file) appendFileSync(file, text);
  };
  const say = (lines: string[]) => {
    if (inActions) {
      const token = (s.token ?? randomUUID)();
      s.print(`::stop-commands::${token}`);
      for (const line of lines) s.print(line);
      s.print(`::${token}::`);
    } else {
      for (const line of lines) s.print(line);
    }
    write("GITHUB_STEP_SUMMARY", fenced(lines));
  };
  try {
    const stage = stageFrom(args.find((arg) => !arg.startsWith("--")));
    const { verdict, lines } = await beforeDeploy(s.clientsFor(stage), stage, {
      evenWithRuns: args.includes("--even-with-runs"),
      ...(s.timing ? { timing: s.timing } : {}),
    });
    say(lines);
    write("GITHUB_OUTPUT", `verdict=${verdict}\n`);
    return 0;
  } catch (error) {
    say((error as Error).message.split("\n"));
    return 1;
  }
}

/** Lines as a Markdown code block. A line can't close it early: its backtick runs are broken up. */
export function fenced(lines: string[]): string {
  const safe = lines.map((line) => line.replace(/`{3,}/g, (run) => run.split("").join(" ")));
  return `\`\`\`\n${safe.join("\n")}\n\`\`\`\n`;
}

if (import.meta.main) {
  process.exitCode = await beforeDeployCommand(process.argv.slice(2), {
    env: process.env,
    clientsFor,
    print: (line) => console.log(line),
  });
}
