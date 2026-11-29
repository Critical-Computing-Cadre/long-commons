import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type CommonsClient, createCommonsClient } from "@long-commons/contract";
import { createFakePlatform } from "@long-commons/fake-platform";
import { compareArms, participation, toCsv } from "./measures/participation.ts";
import { forumResident, forumStandIn } from "./minds/forum-script.ts";
import { modelMind } from "./minds/model.ts";
import { modelFor } from "./minds/providers.ts";
import { type FrozenPlan, loadPlan, PlanProblems } from "./plan/load.ts";
import { formatTable, table } from "./plan/table.ts";
import { type RunStore, readRun, RunStore as Store, writeRun } from "./store.ts";
import { type Minds, RunStopped, runLine } from "./worlds/manager.ts";

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  env: Record<string, string | undefined>;
}

const USAGE = `Commands:
  validate <plan>                 Check a plan and the files it points to
  table <plan>                    Print every world of a plan
  simulate <plan> --out <dir>     Run the plan's simulated worlds and write the run to a folder
      [--minds script|model]      Who plays the members. script is the default, for the fake platform only
      [--platform-url <url>]      Where the platform is, unless the plan's platform is fake.
                                  The grant comes from COMMONS_GRANT
  measure <dir>                   Print a run's measures again from its folder`;

/** A reason to stop that is the researcher's to fix, not a bug. */
class Stop extends Error {}

/** Things worth knowing about a plan that don't stop it running. */
function warnings(frozen: FrozenPlan): string[] {
  const found: string[] = [];
  if (frozen.plan.copies.human > 0) {
    found.push("human worlds aren't built yet, so simulate leaves them out.");
  }
  if (frozen.plan.copies.simulated === 0) found.push("there are no simulated worlds to run.");
  return found;
}

/** Computes a run's measures, writes them into its folder, and prints the comparison by arm. */
async function measure(store: RunStore, dir: string, io: Io): Promise<void> {
  const rows = store.worlds.flatMap((world) =>
    participation(world, store.members, store.events(world.worldId)),
  );
  await mkdir(join(dir, "measures"), { recursive: true });
  await writeFile(join(dir, "measures", "participation.csv"), toCsv(rows));

  const print = (title: string, kind: "stand-in" | "resident") => {
    const cells = [
      ["arm", "worlds", "members", "per member", "sd"],
      ...compareArms(rows, kind).map((arm) => [
        arm.arm,
        String(arm.worlds),
        String(arm.members),
        arm.perMember.toFixed(2),
        arm.sd.toFixed(2),
      ]),
    ];
    const widths = (cells[0] ?? []).map((_, column) =>
      Math.max(...cells.map((line) => (line[column] ?? "").length)),
    );
    io.out(title);
    for (const line of cells) {
      io.out(
        line
          .map((cell, column) => cell.padEnd(widths[column] ?? 0))
          .join("  ")
          .trimEnd(),
      );
    }
  };
  print("What each stand-in wrote (posts and replies), by arm:", "stand-in");
  io.out("");
  print("What each resident wrote (posts and replies), by arm:", "resident");
}

async function simulate(
  planPath: string,
  flags: { out?: string; minds?: string; "platform-url"?: string },
  io: Io,
): Promise<number> {
  if (!flags.out) throw new Stop("simulate needs --out <dir>, a folder to write the run to.");
  const mindsFlag = flags.minds ?? "script";
  if (mindsFlag !== "script" && mindsFlag !== "model") {
    throw new Stop("--minds is script or model.");
  }
  const frozen = await loadPlan(planPath);
  const { community } = frozen.plan;
  const store = new Store(frozen);
  const out = flags.out;
  // Before the run, not after it: a run with models is paid for.
  await mkdir(out, { recursive: true }).catch(() => {
    throw new Stop(`--out ${out} can't be made into a folder.`);
  });

  let client: CommonsClient;
  if (community.platform === "fake") {
    // A day before the plan starts, so the fake's backdated history is in the past.
    const platform = createFakePlatform({
      start: new Date(Date.parse(frozen.plan.start) - 86_400_000),
    });
    client = createCommonsClient({
      baseUrl: "http://fake.platform",
      grant: platform.grantFor(community.study),
      fetch: (request) => platform.app.fetch(request),
    });
  } else {
    const baseUrl = flags["platform-url"];
    if (!baseUrl) {
      throw new Stop(
        `The plan's platform is ${community.platform}, so simulate needs --platform-url <url>.`,
      );
    }
    const grant = io.env.COMMONS_GRANT;
    if (!grant) throw new Stop("Set COMMONS_GRANT to the commons grant for this study.");
    if (mindsFlag === "script") {
      throw new Stop(
        "Scripted minds only know the fake platform's forum. Use --minds model for a real platform.",
      );
    }
    client = createCommonsClient({ baseUrl, grant });
  }

  let minds: Minds;
  if (mindsFlag === "script") {
    minds = { resident: forumResident(), standIn: forumStandIn() };
  } else {
    const { residents, standIns } = frozen;
    if (!residents.model || !standIns.model) {
      throw new Stop("--minds model needs a model in the residents file and the stand-ins file.");
    }
    minds = {
      resident: modelMind(modelFor(residents.model, io.env), store),
      standIn: modelMind(modelFor(standIns.model, io.env), store),
    };
  }

  const worlds = table(frozen).filter((world) => world.simulated).length;
  io.out(`${frozen.plan.line}, version ${frozen.version}: ${worlds} simulated worlds`);
  for (const warning of warnings(frozen)) io.out(`warning: ${warning}`);

  let code = 0;
  try {
    await runLine({ frozen, client, minds, store, log: io.err });
  } catch (error) {
    if (!(error instanceof RunStopped)) {
      // Nothing was made: the platform couldn't be reached, or can't serve this plan.
      const why = error instanceof Error ? error.message : String(error);
      const where = flags["platform-url"] ? ` at ${flags["platform-url"]}` : "";
      throw new Stop(`The run couldn't start on ${community.platform}${where}: ${why}`);
    }
    io.err(error.message);
    io.err(`What was collected before that is in ${out}.`);
    code = 1;
  }
  await writeRun(store, out);
  io.out(`Run written to ${out}`);
  io.out("");
  if (code !== 0) {
    io.out("This run stopped early. The numbers below include a world that didn't finish.");
  }
  await measure(store, out, io);
  return code;
}

/** The command line. Returns the exit code. */
export async function main(argv: string[], io: Io): Promise<number> {
  try {
    const { positionals, values } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        out: { type: "string" },
        minds: { type: "string" },
        "platform-url": { type: "string" },
      },
    });
    const [command, target] = positionals;
    if (!command || !target) throw new Stop(USAGE);

    switch (command) {
      case "validate": {
        const frozen = await loadPlan(target);
        io.out(
          `ok: ${frozen.plan.line}, version ${frozen.version}, ${table(frozen).length} worlds`,
        );
        for (const warning of warnings(frozen)) io.out(`warning: ${warning}`);
        return 0;
      }
      case "table":
        io.out(formatTable(table(await loadPlan(target))));
        return 0;
      case "simulate":
        return await simulate(target, values, io);
      case "measure": {
        const store = await readRun(target).catch(() => {
          throw new Stop(`${target} isn't a run folder.`);
        });
        await measure(store, target, io);
        return 0;
      }
      default:
        throw new Stop(USAGE);
    }
  } catch (error) {
    if (error instanceof Stop || error instanceof PlanProblems) {
      io.err(error.message);
      return 1;
    }
    // parseArgs complains about a flag it doesn't know.
    if (error instanceof TypeError && "code" in error) {
      io.err(`${error.message}\n\n${USAGE}`);
      return 1;
    }
    throw error;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    env: process.env,
  });
}
