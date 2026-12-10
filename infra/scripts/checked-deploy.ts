// `pnpm --dir infra checked-deploy <stage> [--even-with-runs] [-- <cdk's own arguments>]`: a deploy
// by hand that checks first, as a deploy from GitHub does. It runs `before-deploy`'s check, and
// deploys only if that says `deploy`. An asleep or waking stage, launched runs going, or a check
// that can't tell all deploy nothing and exit 1.
//
// A stack's very first deploy can't use it: the admin task the check runs isn't there yet. That one
// is `pnpm --dir infra run deploy -c stage=<stage>`.
import { spawn } from "node:child_process";
import type { Stage } from "../lib/stages.ts";
import { type Clients, clientsFor, stageFrom, type Timing } from "./aws.ts";
import { beforeDeploy } from "./before-deploy.ts";

/** What it reaches outside itself, so a test can hand in its own. */
export type Surroundings = {
  clientsFor: (stage: Stage) => Clients;
  print: (line: string) => void;
  /** Runs `cdk` with these arguments, and gives its exit code. */
  runCdk: (args: string[]) => Promise<number>;
  timing?: Timing;
};

const OWN_FLAGS = ["--even-with-runs"];

/** Checks the stage, then deploys it if nothing holds the deploy. Gives the exit code. */
export async function checkedDeploy(args: string[], s: Surroundings): Promise<number> {
  const split = args.indexOf("--");
  const own = split === -1 ? args : args.slice(0, split);
  const forCdk = split === -1 ? [] : args.slice(split + 1);
  const stray = own.find((arg) => arg.startsWith("--") && !OWN_FLAGS.includes(arg));
  if (stray) {
    s.print(`checked-deploy doesn't know ${stray}. Put cdk's own arguments after --.`);
    return 1;
  }
  let stage: Stage;
  try {
    stage = stageFrom(own.find((arg) => !arg.startsWith("--")));
  } catch (error) {
    s.print((error as Error).message);
    return 1;
  }

  let verdict: string;
  let lines: string[];
  try {
    ({ verdict, lines } = await beforeDeploy(s.clientsFor(stage), stage, {
      evenWithRuns: own.includes("--even-with-runs"),
      ...(s.timing ? { timing: s.timing } : {}),
    }));
  } catch (error) {
    for (const line of (error as Error).message.split("\n")) s.print(line);
    s.print("Nothing was deployed.");
    return 1;
  }
  for (const line of lines) s.print(line);
  if (verdict !== "deploy") {
    s.print("Nothing was deployed.");
    return 1;
  }
  return await s.runCdk(["deploy", "--no-lookups", "-c", `stage=${stage.name}`, ...forCdk]);
}

/** Runs this package's `cdk`, on the same terminal. */
function runCdk(args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "cdk", ...args], {
      cwd: new URL("..", import.meta.url),
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

if (import.meta.main) {
  try {
    process.exitCode = await checkedDeploy(process.argv.slice(2), {
      clientsFor,
      print: (line) => console.log(line),
      runCdk,
    });
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
