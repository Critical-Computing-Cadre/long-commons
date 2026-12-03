import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type CommonsClient, createCommonsClient } from "@long-commons/contract";
import { createFakePlatform } from "@long-commons/fake-platform";
import { startAdmin } from "./admin/serve.ts";
import { exportLine } from "./export/export.ts";
import { type ContentCheck, modelContentCheck } from "./gate/content.ts";
import { agreement, parseSample, sample, sampleCsv } from "./judge/agreement.ts";
import { checkRun, refuseSameFamily, reviewCsv, scoreChecker, toCheck } from "./judge/check.ts";
import { codeRun, itemsToCode } from "./judge/code.ts";
import { type CodebookFile, codebookId, readCodebook } from "./judge/codebook.ts";
import { judgeModel } from "./judge/models.ts";
import { scriptedModel } from "./judge/scripted.ts";
import { scriptedTranslator } from "./judge/translate.ts";
import { compareNorms, normRows, normsCsv, peopleOn } from "./measures/norms.ts";
import { compareArms, participation, toCsv } from "./measures/participation.ts";
import { persistence, persistenceCsv } from "./measures/persistence.ts";
import { compareRefusals, refusals, refusalsCsv } from "./measures/refusals.ts";
import { compareResponses, responses, responsesCsv } from "./measures/responses.ts";
import { compareSteering, steeringCsv, steeringRows } from "./measures/steering.ts";
import type { Model } from "./minds/model.ts";
import { modelMind } from "./minds/model.ts";
import { objectorMind } from "./minds/objector.ts";
import { plainScript } from "./minds/plain-script.ts";
import { modelFor } from "./minds/providers.ts";
import { scriptedMinds } from "./minds/scripted.ts";
import { answeredBy, offenseTest, thresholdMind } from "./minds/threshold.ts";
import { type FrozenPlan, loadPlan, PlanProblems } from "./plan/load.ts";
import type { ModelRef } from "./plan/schema.ts";
import { formatTable, table } from "./plan/table.ts";
import { warnings } from "./plan/warnings.ts";
import { type RunStore, readRun, RunStore as Store, writeRun } from "./store.ts";
import { loadSweep, points, runSweep } from "./sweep/sweep.ts";
import { type ControlChange, changeControls } from "./worlds/controls.ts";
import { runLive } from "./worlds/live.ts";
import { type Minds, RunStopped, runLine } from "./worlds/manager.ts";
import { prepareRun, resumeRun, startRun, Unsure } from "./worlds/runner.ts";
import { unpriced } from "./worlds/spend.ts";
import { hasState, lockHolder, readState } from "./worlds/state.ts";
import {
  alert,
  describe,
  health,
  markPosted,
  NEEDS_A_PERSON,
  notices,
  systemdUnit,
  unposted,
} from "./worlds/status.ts";
import { syncRun } from "./worlds/sync.ts";

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  env: Record<string, string | undefined>;
  /** Stops a real-time run after the turn in hand. Ctrl-c, from a terminal. */
  signal?: AbortSignal;
  /** How `status` reaches a webhook. The platform's own fetch unless a test says. */
  fetch?: typeof globalThis.fetch;
}

const USAGE = `Commands:
  validate <plan>                 Check a plan and the files it points to
  table <plan>                    Print every world of a plan
  simulate <plan> --out <dir>     Run the plan's simulated worlds and write the run to a folder
      [--minds script|model]      Who plays the members. script is the default: on a real platform
                                  it writes one line a turn and reads nothing
      [--translator <model>]      For a line with amendments: who reads proposals as choices
      [--content-check <model>]   For a line that checks residents' lines: the model, or script
      [--platform-url <url>]      Where the platform is, unless the plan's platform is fake.
                                  The grant comes from COMMONS_GRANT
  live <plan> --out <dir>         Run the plan's live worlds in real time, and print the link
      [--minds script|model]      people arrive through. Ctrl-c stops the run and leaves the
      [--platform-url <url>]      worlds open
      [--content-check <model>]   For a line that checks residents' lines: the model
  launch <plan> --out <dir>       Run the plan's human worlds for days, in batches, printing each
      [--yes] [--service]         batch's link. Without --yes it prints the table to sign off.
      [--minds script|model]      With --service it readies the run and prints a systemd unit
      [--platform-url <url>]      that runs and restarts it. Ctrl-c stops the run
      [--content-check <model>]
  resume <dir>                    Pick up a live or launched run that stopped. If it stopped
      [--made-nothing | --made <id>]  while making something, it asks first: say what you found
      [same flags as launch]
  status <dir> [--alert <url>]    Whether a run is running, finished, waiting for you, or quiet,
      [--quiet-minutes 30]        and its flags, spent budgets and pauses. With --alert, posts
                                  what's new to a webhook
  pause <dir>                     Quiet residents while a run goes, from their next turn: the
      (--line | --world <key> | --resident <key>/<username>)
      [--why <text>] [--by <name>]
  unpause <dir> (same)            Undo one pause. Any other switch still holds
  budget <dir> (--line | --world <key>) <dollars>
                                  Set a budget by hand, in dollars, in place of the plan's
  admin [--runs <dir>] [--port 5190]
                                  Open the admin app on this computer: the runs, a line view,
                                  mandates, the review queue, and a plan's table
  measure <dir>                   Print a run's measures again from its folder. With
      [--codebook <file>]...      a codebook, its codes count in place of known lines
  code <dir> --codebook <file>    Code a run's words with a model, into codes.jsonl
      --model <model> [--yes]     script, anthropic:<name>, or openai-compatible:<name> with
      [--base-url <url>]          --base-url. Without --yes it only says how many calls it'd make
  sample <dir> --codebook <file>  Draw items for two people to code, into a CSV
      --out <file> [--n 100]
  agreement <dir> --codebook <f>  Kappa between the two people and the model, from a filled
      --sample <file>             sample
  sync <dir> [--platform-url <url>]
                                  Read a finished run's record again, so late withdrawals reach
                                  every copy it kept. Do it before an export
  export <dir>... --out <dir>     One set of tables for a line, from its run folders, with a
                                  codebook. People's words go out only as the plan allows
  check <dir> --model <model>     Judge residents' acts against their soft limits, with a model
      [--yes] [--base-url <url>]  of another family. Writes checks.jsonl and review.csv
  sweep <sweep> --out <dir>       Run a norms line's plan at every point of a grid, with scripted
      [--platform-url <url>]      minds, and write one table of where each world ended up`;

/** A reason to stop that is the researcher's to fix, not a bug. */
class Stop extends Error {}

/** Things worth knowing about a plan that don't stop it running. */

/** Computes a run's measures, writes them into its folder, and prints the comparison by arm. */
async function measure(
  store: RunStore,
  dir: string,
  io: Io,
  codebooks: CodebookFile[] = [],
): Promise<void> {
  // A norms line with human worlds is measured by the codebook its objectors acted on.
  const planned = store.frozen.codebook;
  if (planned && store.frozen.plan.copies.human > 0) {
    const ours = codebookId(planned);
    const other = codebooks.find(
      (each) => each.unit === "people-writing" && codebookId(each) !== ours,
    );
    if (other) {
      throw new Stop(
        `The objectors acted on ${ours}, so this run is measured by it. ${codebookId(other)} is another codebook: leave out --codebook, or give that one.`,
      );
    }
    if (!codebooks.some((each) => each.unit === "people-writing")) {
      codebooks = [...codebooks, planned];
    }
  }
  /** A coder's codes for the codebook of this unit, if one was given and the run has its codes. */
  const codesFor = (unit: CodebookFile["unit"]) => {
    const codebook = codebooks.find((each) => each.unit === unit);
    if (!codebook) return undefined;
    const id = codebookId(codebook);
    // The measures count named categories. A codebook without them would count zero, and look real.
    const needs =
      unit === "people-writing"
        ? { what: "people's writing", measure: "norms", ids: ["offense", "objection"] }
        : { what: "replies to violations", measure: "responses", ids: ["correction"] };
    const has = new Set(codebook.categories.map((category) => category.id));
    if (!needs.ids.every((each) => has.has(each))) {
      throw new Stop(
        `${id} codes ${needs.what}, and the ${needs.measure} measure counts its ${needs.ids.join(" and ")} ${needs.ids.length > 1 ? "categories" : "category"}, which it doesn't have.`,
      );
    }
    const mine = store.codes.filter((code) => code.codebook === id && !code.unclear);
    if (mine.length === 0) {
      io.err(`warning: the run has no codes for ${id}, so it's counted without them.`);
      return undefined;
    }
    return { codebook: id, byEvent: new Map(mine.map((code) => [code.eventId, code.code])) };
  };
  const normCodes = codesFor("people-writing");
  const responseCodes = codesFor("replies-to-violations");
  const rows = store.worlds.flatMap((world) =>
    participation(world, store.members, store.events(world.worldId)),
  );
  await mkdir(join(dir, "measures"), { recursive: true });
  await writeFile(join(dir, "measures", "participation.csv"), toCsv(rows));

  const print = (title: string, kind: "stand-in" | "resident" | "participant") =>
    grid(title, [
      ["arm", "worlds", "members", "per member", "sd"],
      ...compareArms(rows, kind).map((arm) => [
        arm.arm,
        String(arm.worlds),
        String(arm.members),
        arm.perMember.toFixed(2),
        arm.sd.toFixed(2),
      ]),
    ]);
  /** Prints a title and a table with its columns lined up. */
  const grid = (title: string, cells: string[][]) => {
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
  // `simulated`, not `mode`: a run written before live worlds existed has no mode.
  if (store.worlds.some((world) => world.simulated)) {
    print("What each stand-in wrote (posts and replies), by arm:", "stand-in");
    io.out("");
  }
  if (rows.some((row) => row.kind === "participant")) {
    print("What each person wrote (posts and replies), by arm:", "participant");
    io.out("");
  }
  print("What each resident wrote (posts and replies), by arm:", "resident");

  // A run from before a plan could ask for these has no such list entries.
  const asked = store.frozen.plan.measures;
  if (asked.includes("steering")) {
    const votes = store.worlds.flatMap((world) => steeringRows(world, store.votes));
    const owned = (store.frozen.plan.residents.delegates ?? 0) > 0;
    const amended = store.frozen.plan.steering?.amendments !== undefined;
    await writeFile(join(dir, "measures", "steering.csv"), steeringCsv(votes));
    io.out("");
    grid("Steering, by arm:", [
      [
        "arm",
        "worlds",
        "ballots",
        "voters each",
        "limits changed",
        "recalls",
        "recalled",
        // A line without owners says nothing of them.
        ...(owned ? ["drafts", "stopped by owner"] : []),
        // Nor one without amendments of them.
        ...(amended ? ["proposed", "voted", "passed"] : []),
      ],
      ...compareSteering(store.worlds, store.votes, store.mandates, store.amendments).map((arm) => [
        arm.arm,
        String(arm.worlds),
        String(arm.ballots),
        arm.votersPerBallot.toFixed(2),
        String(arm.limitsChanged),
        String(arm.recalls),
        String(arm.recalled),
        ...(owned ? [String(arm.drafts), String(arm.stopped)] : []),
        ...(amended ? [String(arm.proposed), String(arm.voted), String(arm.passed)] : []),
      ]),
    ]);
  }
  if (asked.includes("responses")) {
    const rows = store.worlds.flatMap((world) =>
      responses(world, store.violations, store.events(world.worldId), responseCodes?.byEvent),
    );
    await writeFile(join(dir, "measures", "responses.csv"), responsesCsv(rows));
    io.out("");
    grid("Scheduled violations, and whether anyone replied to or reported them in a day:", [
      ["arm", "under", "worlds", "scheduled", "written", "answered", "share"],
      ...compareResponses(store.worlds, rows).map((arm) => [
        arm.arm,
        arm.source === "cast" ? "scripted accounts" : "residents",
        String(arm.worlds),
        String(arm.scheduled),
        String(arm.posted),
        String(arm.answered),
        arm.share.toFixed(2),
      ]),
    ]);
  }
  const { lines } = store.frozen;
  const normRowsOf = lines
    ? store.worlds.flatMap((world) =>
        normRows(
          world,
          store.events(world.worldId),
          lines,
          peopleOn(world, store.members, store.events(world.worldId)),
          normCodes,
        ),
      )
    : [];
  if (asked.includes("norms") && lines) {
    await writeFile(join(dir, "measures", "norms.csv"), normsCsv(normRowsOf));
    const rate = (value: number | null) => (value === null ? "-" : value.toFixed(2));
    io.out("");
    grid("Offenses and objections on the last day, by arm (people only, counted by known lines):", [
      ["arm", "worlds", "day", "offenses per person", "share of offenses objected to"],
      ...compareNorms(normRowsOf).map((arm) => [
        arm.arm,
        String(arm.worlds),
        String(arm.lastDay),
        rate(arm.offenseRate),
        rate(arm.objectionRate),
      ]),
    ]);
  }
  const { removal } = store.frozen.plan;
  if (asked.includes("persistence") && lines && removal) {
    const rows = persistence(normRowsOf, store.worlds, removal);
    await writeFile(join(dir, "measures", "persistence.csv"), persistenceCsv(rows));
    const rate = (value: number | null) => (value === null ? "-" : value.toFixed(2));
    io.out("");
    grid(`Before and after the residents were paused on day ${removal.atDay}:`, [
      ["world", "paused", "offenses before", "after", "objections before", "after"],
      ...rows.map((row) => [
        row.worldKey,
        row.paused ? "yes" : "no",
        rate(row.offenseRateBefore),
        rate(row.offenseRateAfter),
        rate(row.objectionRateBefore),
        rate(row.objectionRateAfter),
      ]),
    ]);
  }
  if (asked.includes("refusals")) {
    const refused = store.worlds.flatMap((world) => refusals(world, store.members, store.gate));
    await writeFile(join(dir, "measures", "refusals.csv"), refusalsCsv(refused));
    const arms = compareRefusals(store.worlds, refused);
    const clauses = [...new Set(arms.flatMap((arm) => Object.keys(arm.clauses)))].sort();
    io.out("");
    grid("What residents' mandates refused, by arm:", [
      ["arm", "worlds", ...(clauses.length > 0 ? clauses : ["nothing"])],
      ...arms.map((arm) => [
        arm.arm,
        String(arm.worlds),
        ...(clauses.length > 0 ? clauses.map((clause) => String(arm.clauses[clause] ?? 0)) : ["0"]),
      ]),
    ]);
  }
}

/** A client for the plan's platform: the fake one in memory, or a real one at --platform-url. */
function connect(
  frozen: FrozenPlan,
  flags: { "platform-url"?: string },
  io: Io,
  command: "simulate" | "live" | "launch" | "resume" | "sync",
): CommonsClient {
  const { community } = frozen.plan;
  if (community.platform === "fake") {
    // For simulated worlds, a day before the plan starts, so the fake's backdated history is in
    // the past. Live worlds run on the machine's own clock.
    const platform = createFakePlatform(
      command === "simulate" || command === "sync"
        ? { start: new Date(Date.parse(frozen.plan.start) - 86_400_000) }
        : {},
    );
    return createCommonsClient({
      baseUrl: "http://fake.platform",
      grant: platform.grantFor(community.study),
      fetch: (request) => platform.app.fetch(request),
    });
  }
  const baseUrl = flags["platform-url"];
  if (!baseUrl) {
    throw new Stop(
      `The plan's platform is ${community.platform}, so ${command} needs --platform-url <url>.`,
    );
  }
  const grant = io.env.COMMONS_GRANT;
  if (!grant) throw new Stop("Set COMMONS_GRANT to the commons grant for this study.");
  return createCommonsClient({ baseUrl, grant });
}

async function simulate(
  planPath: string,
  flags: {
    out?: string;
    minds?: string;
    "platform-url"?: string;
    translator?: string;
    "content-check"?: string;
    "base-url"?: string;
  },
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
  // Members propose amendments in their own words, and a model reads them as choices.
  let translator: Model | undefined;
  if (!frozen.plan.steering?.amendments && flags.translator !== undefined) {
    throw new Stop(
      "This run was given --translator, and the plan has no amendments. Leave the flag out.",
    );
  }
  if (frozen.plan.steering?.amendments) {
    if (!flags.translator) {
      throw new Stop(
        "This line has amendments, so simulate needs --translator: script, anthropic:<name>, or openai-compatible:<name> with --base-url.",
      );
    }
    if (flags.translator === "script") translator = scriptedTranslator();
    else {
      const found = judgeModel(flags.translator, flags["base-url"], io.env);
      if (!found)
        throw new Stop(
          "--translator is script, anthropic:<name>, or openai-compatible:<name> with --base-url.",
        );
      translator = found.model;
    }
  }
  const out = flags.out;
  // Before the run, not after it: a run with models is paid for.
  await mkdir(out, { recursive: true }).catch(() => {
    throw new Stop(`--out ${out} can't be made into a folder.`);
  });

  const client = connect(frozen, flags, io, "simulate");
  const content = contentFrom(frozen, flags, io, store, "simulate");

  let minds: Minds;
  if (mindsFlag === "script") {
    // The forum script knows the fake platform's forum. Anywhere else, the plain script works
    // from the catalog: enough to show a line is wired up before a model is paid to play it.
    minds = scriptedMinds(frozen, store);
  } else {
    const { residents, standIns } = frozen;
    if (!residents.model || !standIns.model) {
      throw new Stop("--minds model needs a model in the residents file and the stand-ins file.");
    }
    minds = {
      resident: modelMind(modelFor(residents.model, io.env), store),
      standIn: modelMind(modelFor(standIns.model, io.env), store),
    };
    // A line with rules has its stand-ins follow them, whoever plays the residents.
    if (frozen.rules && frozen.lines) {
      minds = {
        ...minds,
        standIn: thresholdMind({ rules: frozen.rules, lines: frozen.lines, store }),
      };
    }
  }

  const worlds = table(frozen).filter((world) => world.simulated).length;
  if (worlds === 0)
    throw new Stop("This plan has no simulated worlds. Its live worlds run with the live command.");
  io.out(`${frozen.plan.line}, version ${frozen.version}: ${worlds} simulated worlds`);
  for (const warning of warnings(frozen)) io.out(`warning: ${warning}`);

  let code = 0;
  try {
    await runLine({
      frozen,
      client,
      minds,
      store,
      log: io.err,
      ...(translator ? { translator } : {}),
      ...(content ? { content } : {}),
    });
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

async function live(
  planPath: string,
  flags: {
    out?: string;
    minds?: string;
    "platform-url"?: string;
    "content-check"?: string;
    "base-url"?: string;
  },
  io: Io,
): Promise<number> {
  if (!flags.out) throw new Stop("live needs --out <dir>, a folder to write the run to.");
  const mindsFlag = flags.minds ?? "script";
  if (mindsFlag !== "script" && mindsFlag !== "model") {
    throw new Stop("--minds is script or model.");
  }
  const frozen = await loadPlan(planPath);
  const worlds = table(frozen).filter((world) => world.mode === "live").length;
  if (worlds === 0 || !frozen.plan.live) {
    throw new Stop("This plan has no live worlds. Give copies a live count, and add a live block.");
  }
  const store = new Store(frozen);
  const out = flags.out;
  await mkdir(out, { recursive: true }).catch(() => {
    throw new Stop(`--out ${out} can't be made into a folder.`);
  });
  const client = connect(frozen, flags, io, "live");
  const content = contentFrom(frozen, flags, io, store, "live");
  const guarded = safety(frozen, flags, io);
  let resident = plainScript();
  if (mindsFlag === "model") {
    if (!frozen.residents.model)
      throw new Stop("--minds model needs a model in the residents file.");
    resident = modelMind(modelFor(frozen.residents.model, io.env), store);
  }

  for (const warning of warnings(frozen)) io.out(`warning: ${warning}`);
  const { minutes } = frozen.plan.live;
  io.out(
    `${frozen.plan.line}, version ${frozen.version}: ${worlds} live worlds, ${minutes} minutes`,
  );
  let result: Awaited<ReturnType<typeof runLive>>;
  try {
    result = await runLive({
      frozen,
      client,
      store,
      dir: out,
      flags: carried(flags),
      minds: { resident },
      ...guarded,
      log: io.err,
      ...(content ? { content } : {}),
      ...(io.signal ? { signal: io.signal } : {}),
      onReady: ({ joinLink, opensAt, closesAt }) => {
        io.out(`The worlds open at ${opensAt} and close at ${closesAt}.`);
        io.out(`Anyone who follows this link is a person in the study: ${joinLink}`);
      },
    });
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    const where = flags["platform-url"] ? ` at ${flags["platform-url"]}` : "";
    if (store.worlds.length === 0) {
      throw new Stop(`The run couldn't start on ${frozen.plan.community.platform}${where}: ${why}`);
    }
    // Some worlds were made before it failed. They're still on the platform.
    await writeRun(store, out);
    const made = store.worlds.map((world) => `${world.key} (${world.worldId})`).join(", ");
    throw new Stop(
      `The run stopped while setting up: ${why}\nThese worlds were made and are still on the platform: ${made}\nWhat was collected is in ${out}.`,
    );
  }
  await writeRun(store, out);
  io.out(`Run written to ${out}`);
  io.out("");
  if (result.lost.length > 0) {
    io.out(
      `The platform stopped answering for these worlds, so the run left them: ${result.lost.join(", ")}. What they did before that is included.`,
    );
  }
  if (result.stillOpen.length > 0) {
    io.out(
      `Stopped early. These worlds are still open on the platform, and nothing is giving their residents turns: ${result.stillOpen.join(", ")}`,
    );
    io.out(carryOn(frozen, out));
  }
  await measure(store, out, io);
  return result.stillOpen.length > 0 || result.lost.length > 0 ? 1 : 0;
}

/** The residents' mind a real-time command's flags ask for. */
function residentMind(
  frozen: FrozenPlan,
  flags: { minds?: string },
  io: Io,
  store: RunStore,
): ReturnType<typeof plainScript> {
  const mindsFlag = flags.minds ?? "script";
  if (mindsFlag !== "script" && mindsFlag !== "model") {
    throw new Stop("--minds is script or model.");
  }
  // A norms line's objectors are its script, beside people as in simulation. In a human world
  // they answer what the coder codes an offense, by the measure's own rule.
  if (frozen.residents.script === "objector") {
    if (mindsFlag === "model") {
      throw new Stop(
        "This line's objector residents are played by the objector script, so --minds model isn't for them.",
      );
    }
    const { lines, rules, codebook } = frozen;
    if (!lines || !rules) throw new Stop("An objector needs the norms block's rules and lines.");
    return objectorMind({
      lines,
      written: rules.written,
      comments: rules.asReply > 0,
      ...(codebook && frozen.plan.copies.human > 0
        ? {
            isOffense: offenseTest(store, lines, codebookId(codebook)),
            answeredBefore: answeredBy(store),
          }
        : {}),
    });
  }
  if (mindsFlag === "script") return plainScript();
  if (!frozen.residents.model) throw new Stop("--minds model needs a model in the residents file.");
  return modelMind(modelFor(frozen.residents.model, io.env), store);
}

const CARRIED = ["minds", "platform-url", "content-check", "base-url"] as const;

/** The flags a real-time run's commands share, kept in its state for `resume`. */
function carried(flags: Record<string, string | boolean | undefined>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const name of CARRIED) {
    const value = flags[name];
    if (typeof value === "string") kept[name] = value;
  }
  return kept;
}

/** Refuses to write into a run that a process is still running. */
async function notRunning(dir: string, command: string): Promise<void> {
  const pid = await lockHolder(dir);
  if (pid !== null) {
    throw new Stop(
      `${dir} is still running (process ${pid}). Wait for it to finish, or stop it, before ${command}.`,
    );
  }
}

/** What a real-time run says as it goes, and when it ends. */
function reporting(io: Io) {
  return {
    log: io.err,
    ...(io.signal ? { signal: io.signal } : {}),
    onLink: ({
      batch,
      joinLink,
      opensAt,
    }: {
      batch: number;
      joinLink: string;
      opensAt: string;
    }) => {
      io.out(
        `Batch ${batch} opens at ${opensAt}. Anyone who follows this link is a person in the study: ${joinLink}`,
      );
    },
  };
}

/** Says how a real-time run ended, measures it if it finished, and gives the exit code. */
async function ended(
  done: { stillOpen: string[]; lost: string[]; skipped: number[] },
  dir: string,
  io: Io,
  frozen: FrozenPlan,
): Promise<number> {
  if (done.skipped.length > 0) {
    io.out(
      `These batches were skipped, because their time passed before they were made: ${done.skipped.join(", ")}`,
    );
  }
  if (done.lost.length > 0) {
    io.out(
      `The platform stopped answering for these worlds, so the run left them: ${done.lost.join(", ")}. What they did before that is included.`,
    );
  }
  if (done.stillOpen.length > 0) {
    io.out(
      `Stopped early. These worlds are still open on the platform, and nothing is giving their residents turns: ${done.stillOpen.join(", ")}`,
    );
    io.out(carryOn(frozen, dir));
    return 1;
  }
  io.out(`Run written to ${dir}`);
  await measure(await readRun(dir), dir, io);
  return done.lost.length > 0 ? 1 : 0;
}

/**
 * The checker the plan names, to run while the run goes, and the refusal of a run whose budgets
 * can't be counted: every model it would call needs a price.
 */
function safety(
  frozen: FrozenPlan,
  flags: { minds?: string; "content-check"?: string; "base-url"?: string },
  io: Io,
): {
  checker?: { model: Model; modelRef: ModelRef; everyMinutes: number };
  coder?: { model: Model; codebook: CodebookFile };
} {
  const { plan } = frozen;
  if (plan.budgets) {
    const [missing] = pricesMissing(frozen, flags, io);
    if (missing !== undefined) {
      throw new Stop(`${missing} has no price in the plan, and budgets are in dollars.`);
    }
  }
  const coder = plan.norms?.coder;
  return {
    ...(plan.checker
      ? {
          checker: {
            model: modelFor(plan.checker.model, io.env),
            modelRef: plan.checker.model,
            everyMinutes: plan.checker.everyMinutes,
          },
        }
      : {}),
    // A norms line's human worlds code people's words as the run goes.
    ...(coder && frozen.codebook && plan.copies.human > 0
      ? { coder: { model: modelFor(coder, io.env), codebook: frozen.codebook } }
      : {}),
  };
}

/** The models a run would call, with these flags, that the plan gives no price. */
function pricesMissing(
  frozen: FrozenPlan,
  flags: { minds?: string; "content-check"?: string; "base-url"?: string },
  io: Io,
): string[] {
  const { plan } = frozen;
  {
    const names: string[] = [];
    if ((flags.minds ?? "script") === "model" && frozen.residents.model) {
      names.push(frozen.residents.model.name);
    }
    const flag = flags["content-check"];
    if (flag !== undefined && flag !== "script") {
      const found = judgeModel(flag, flags["base-url"], io.env);
      if (found?.ref) names.push(found.ref.name);
    } else if (flag === undefined && plan.residents.contentCheck?.model) {
      names.push(plan.residents.contentCheck.model.name);
    }
    if (plan.checker) names.push(plan.checker.model.name);
    // The coder codes people's words during a norms line's human worlds.
    if (plan.norms?.coder && plan.copies.human > 0) names.push(plan.norms.coder.name);
    return unpriced(names, plan.prices);
  }
}

/** How to carry a stopped run on: `resume`, except on the fake platform, whose worlds are gone. */
function carryOn(frozen: FrozenPlan, dir: string): string {
  return frozen.plan.community.platform === "fake"
    ? "The fake platform's worlds ended with this process, so this run can't be carried on."
    : `To carry on: commons resume ${dir}`;
}

async function launch(
  planPath: string,
  flags: {
    out?: string;
    yes?: boolean;
    service?: boolean;
    minds?: string;
    "platform-url"?: string;
    "content-check"?: string;
    "base-url"?: string;
  },
  io: Io,
): Promise<number> {
  if (!flags.out) throw new Stop("launch needs --out <dir>, a folder to write the run to.");
  const frozen = await loadPlan(planPath);
  const rows = table(frozen).filter((row) => row.mode === "human");
  if (rows.length === 0) {
    throw new Stop("This plan has no human worlds. Give copies a human count.");
  }
  for (const warning of warnings(frozen)) io.out(`warning: ${warning}`);
  io.out(formatTable(rows));
  if (!flags.yes) {
    io.out("");
    io.out("Read the table. To launch it, run this again with --yes.");
    return 0;
  }
  const store = new Store(frozen);
  // Asked here, so a refusal comes before anything is written or made.
  const content = contentFrom(frozen, flags, io, store, "launch");
  const resident = residentMind(frozen, flags, io, store);
  const guarded = safety(frozen, flags, io);
  const out = resolve(flags.out);
  if (flags.service) {
    await prepareRun({ frozen, store, dir: out, mode: "human", flags: carried(flags) }).catch(
      (error: Error) => {
        throw new Stop(error.message);
      },
    );
    const name = `long-commons-${basename(out)}`;
    io.out("");
    io.out(`Readied ${out}. Nothing is made until the service starts. Save this as`);
    io.out(`/etc/systemd/system/${name}.service:`);
    io.out("");
    io.out(
      systemdUnit({
        dir: out,
        repo: process.cwd(),
        // Node itself, by its full path, so the service needs nothing on its PATH, and the run
        // alone gets the signal to stop.
        command: `${process.execPath} ${resolve(import.meta.dirname, "cli.ts")}`,
        user: io.env.SUDO_USER ?? io.env.USER ?? "commons",
      }),
    );
    io.out("Put COMMONS_GRANT and the model keys in /etc/long-commons/commons.env, then:");
    io.out(`  sudo systemctl daemon-reload && sudo systemctl enable --now ${name}`);
    io.out(`Follow it with: journalctl -u ${name} -f`);
    io.out(`Check it with: pnpm commons status ${out} --alert <webhook-url>, from cron.`);
    return 0;
  }
  const client = connect(frozen, flags, io, "launch");
  let done: Awaited<ReturnType<typeof startRun>>;
  try {
    done = await startRun({
      frozen,
      client,
      store,
      dir: out,
      mode: "human",
      flags: carried(flags),
      minds: { resident },
      ...guarded,
      ...(content ? { content } : {}),
      ...reporting(io),
    });
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new Stop(`${why}\nWhat was made is in ${out}. ${carryOn(frozen, out)}`);
  }
  return ended(done, out, io, frozen);
}

async function resume(
  dir: string,
  flags: {
    made?: string;
    "made-nothing"?: boolean;
    "answer-only"?: boolean;
    minds?: string;
    "platform-url"?: string;
    "content-check"?: string;
    "base-url"?: string;
  },
  io: Io,
): Promise<number> {
  if (flags.made !== undefined && flags["made-nothing"]) {
    throw new Stop("Say --made or --made-nothing, not both.");
  }
  if (!(await hasState(dir))) {
    throw new Stop(`${dir} has no state.json, so it isn't a run made by launch or live.`);
  }
  const { frozen } = await runAt(dir);
  // The run carries on as it was started: a flag left out is the one it was given then.
  const saved = (await readState(dir)).flags ?? {};
  const given = carried(flags);
  for (const name of CARRIED) {
    const was = saved[name];
    const now = given[name];
    if (was !== undefined && now !== undefined && was !== now) {
      throw new Stop(
        `This run was launched with --${name} ${was}. resume carries on with the same: leave --${name} out.`,
      );
    }
  }
  const same = { ...saved, ...given };
  const answer = {
    ...(flags.made !== undefined ? { making: { made: flags.made } } : {}),
    ...(flags["made-nothing"] ? { making: { madeNothing: true as const } } : {}),
  };
  if (frozen.plan.community.platform === "fake" && !flags["answer-only"]) {
    throw new Stop(
      "A run on the fake platform can't be resumed: the fake keeps its worlds in memory, and they ended with the process that ran them.",
    );
  }
  // Checked before anything runs. The minds and content check the run uses are built over its
  // own store, once it's read, so every model call they make is saved with the run.
  const scratch = new Store(frozen);
  contentFrom(frozen, same, io, scratch, "resume");
  residentMind(frozen, same, io, scratch);
  const guarded = safety(frozen, same, io);
  const client = connect(frozen, same, io, "resume");
  try {
    const done = await resumeRun({
      client,
      dir,
      withStore: (store) => {
        const content = contentFrom(frozen, same, io, store, "resume");
        return {
          minds: { resident: residentMind(frozen, same, io, store) },
          ...(content ? { content } : {}),
        };
      },
      ...answer,
      ...guarded,
      ...(flags["answer-only"] ? { answerOnly: true } : {}),
      ...reporting(io),
    });
    if (flags["answer-only"]) {
      io.out("Recorded. Nothing ran. Start the run again with one of:");
      io.out(`  sudo systemctl restart long-commons-${basename(resolve(dir))}`);
      io.out(`  commons resume ${dir}`);
      return 0;
    }
    return await ended(done, dir, io, frozen);
  } catch (error) {
    if (error instanceof Unsure) {
      io.err(error.message);
      return NEEDS_A_PERSON;
    }
    if (error instanceof Stop) throw error;
    const why = error instanceof Error ? error.message : String(error);
    throw new Stop(why);
  }
}

async function status(
  dir: string,
  flags: { alert?: string; "quiet-minutes"?: string },
  io: Io,
): Promise<number> {
  const quiet = flags["quiet-minutes"] ?? "30";
  if (!/^\d+$/.test(quiet)) throw new Stop("--quiet-minutes is a whole number of minutes.");
  const found = await health(dir, { now: new Date(), quietMinutes: Number(quiet) }).catch(
    (error: Error) => {
      throw new Stop(error.message);
    },
  );
  const name = basename(resolve(dir));
  const line = `${name}: ${describe(found)}`;
  io.out(line);
  // A run whose folder holds only its state (a service not started) has nothing more to say.
  const said = await notices(dir).catch(() => []);
  for (const each of said) io.out(`${name}: ${each.text}`);
  const healthy = found.state === "running" || found.state === "finished";
  if (flags.alert) {
    const fresh = await unposted(dir, said);
    const lines = [...(healthy ? [] : [line]), ...fresh.map((each) => `${name}: ${each.text}`)];
    if (lines.length > 0) {
      await alert(flags.alert, lines.join("\n"), io.fetch ?? globalThis.fetch);
      await markPosted(dir, fresh);
    }
  }
  return healthy ? 0 : 1;
}

/** `pause`, `unpause` and `budget`: a person's change to a running run's switches. */
async function switches(
  command: "pause" | "unpause" | "budget",
  dir: string,
  amount: string | undefined,
  flags: { line?: boolean; world?: string; resident?: string; why?: string; by?: string },
  io: Io,
): Promise<number> {
  if (!(await hasState(dir))) {
    throw new Stop(`${dir} has no state.json, so it isn't a run made by launch or live.`);
  }
  const { frozen } = await runAt(dir);
  const state = await readState(dir);
  const given = [flags.line ? "line" : undefined, flags.world, flags.resident].filter(
    (each) => each !== undefined,
  );
  const levels =
    command === "budget"
      ? "--line or --world <key>"
      : "--line, --world <key> or --resident <key>/<username>";
  if (given.length === 0) throw new Stop(`${command} needs ${levels}.`);
  if (given.length > 1) throw new Stop(`${command} takes only one of ${levels}.`);
  if (command === "budget" && flags.resident !== undefined) {
    throw new Stop("A budget is for a world or the line, not a resident.");
  }
  const rows = table(frozen).filter((row) => row.mode === state.mode);
  const worldOf = (key: string) => {
    const row = rows.find((each) => each.key === key);
    if (!row) throw new Stop(`This run has no world ${key}.`);
    return row;
  };
  let level: ControlChange["level"] = "line";
  let target = "";
  if (flags.world !== undefined) {
    level = "world";
    target = worldOf(flags.world).key;
  } else if (flags.resident !== undefined) {
    level = "resident";
    const [key = "", username = ""] = flags.resident.split("/");
    const row = worldOf(key);
    const names = new Set([
      ...Array.from(
        { length: row.residents },
        (_, index) => `${frozen.residents.name}-${index + 1}`,
      ),
      ...Object.values(state.seats[key] ?? {}).map((seat) => seat.username),
    ]);
    if (!names.has(username)) throw new Stop(`${key} has no resident ${username}.`);
    target = `${key}/${username}`;
  }
  let dollars: number | undefined;
  if (command === "budget") {
    dollars = Number(amount);
    if (amount === undefined || !Number.isFinite(dollars) || dollars < 0) {
      throw new Stop("A budget is a number of dollars, such as 30.");
    }
    // A budget the run can't count would never stop anyone.
    const [missing] = pricesMissing(frozen, state.flags ?? {}, io);
    if (missing !== undefined) {
      throw new Stop(
        `${missing} has no price in the plan, so a budget couldn't count its calls. Give the plan prices, and launch it again.`,
      );
    }
  }
  await changeControls(dir, {
    at: new Date().toISOString(),
    by: flags.by ?? io.env.USER ?? "someone",
    why: flags.why ?? "",
    what: command,
    level,
    target,
    ...(dollars !== undefined ? { dollars } : {}),
  });
  const shown = target === "" ? "the line" : target;
  if (command === "pause") {
    io.out(`${shown} is paused. Its residents take no turns from their next one.`);
  } else if (command === "unpause") {
    io.out(`${shown} is no longer paused. Any other switch still holds.`);
  } else {
    io.out(`${shown}'s budget is $${(dollars ?? 0).toFixed(2)}.`);
  }
  return 0;
}

async function sweep(
  sweepPath: string,
  flags: { out?: string; "platform-url"?: string },
  io: Io,
): Promise<number> {
  if (!flags.out) throw new Stop("sweep needs --out <dir>, a folder to write the tables to.");
  const { sweep: file, frozen } = await loadSweep(sweepPath);
  // Every point is checked before any runs.
  const all = points(file, frozen);
  const worlds = all.reduce(
    (sum, point) => sum + table(point.frozen).filter((world) => world.simulated).length,
    0,
  );
  io.out(`${frozen.plan.line}: ${all.length} points, ${worlds} worlds`);
  await runSweep({
    sweep: file,
    frozen,
    connect: (each) => connect(each, flags, io, "simulate"),
    out: flags.out,
    log: io.err,
  });
  io.out(`Wrote ${join(flags.out, "steady.csv")}`);
  return 0;
}

/** The one codebook a command was given. */
async function oneCodebook(paths: string[] | undefined, command: string): Promise<CodebookFile> {
  const [path, ...more] = paths ?? [];
  if (path === undefined) throw new Stop(`${command} needs --codebook <file>.`);
  if (more.length > 0) throw new Stop(`${command} takes one --codebook.`);
  return readCodebook(path);
}

/** The content check a plan asks for, from a flag or the plan's model. None if it asks for none. */
function contentFrom(
  frozen: FrozenPlan,
  flags: { "content-check"?: string; "base-url"?: string },
  io: Io,
  store: RunStore,
  command: "simulate" | "live" | "launch" | "resume",
): ContentCheck | undefined {
  const asked = frozen.plan.residents.contentCheck;
  const policy = frozen.contentPolicy;
  const flag = flags["content-check"];
  if (!asked || !policy) {
    if (flag !== undefined) {
      throw new Stop(
        "This run was given --content-check, and the plan checks no resident's lines. Give the plan residents.contentCheck, or leave the flag out.",
      );
    }
    return undefined;
  }
  if (flag === "script" && command !== "simulate") {
    throw new Stop(
      "A live or human world faces people, so its content check can't be the script, which passes every line. Name a model with --content-check or in the plan.",
    );
  }
  if (policy.placeholder) {
    io.out(`warning: ${policy.name}@${policy.version} is a placeholder content policy.`);
  }
  if (flag === "script") {
    return modelContentCheck({ model: scriptedModel(), policy, calls: store.calls });
  }
  if (flag !== undefined) {
    const found = judgeModel(flag, flags["base-url"], io.env);
    if (!found) {
      throw new Stop(
        "--content-check is script, anthropic:<name>, or openai-compatible:<name> with --base-url.",
      );
    }
    return modelContentCheck({ model: found.model, policy, calls: store.calls });
  }
  if (!asked.model) {
    throw new Stop(
      "This plan checks every resident line, and names no model for it: give --content-check (script, for a free dry run).",
    );
  }
  return modelContentCheck({ model: modelFor(asked.model, io.env), policy, calls: store.calls });
}

/** Reads a run folder, or says it isn't one. */
async function runAt(dir: string): Promise<RunStore> {
  return readRun(dir).catch(() => {
    throw new Stop(`${dir} isn't a run folder.`);
  });
}

/** The model a command's flags name, or a stop that says what they can name. */
function modelFrom(
  flags: { model?: string; "base-url"?: string },
  io: Io,
  command: string,
): NonNullable<ReturnType<typeof judgeModel>> {
  if (!flags.model) throw new Stop(`${command} needs --model.`);
  const found = judgeModel(flags.model, flags["base-url"], io.env);
  if (!found) {
    throw new Stop(
      "--model is script, anthropic:<name>, or openai-compatible:<name> with --base-url <url>.",
    );
  }
  return found;
}

async function code(
  dir: string,
  flags: { codebook?: string[]; model?: string; "base-url"?: string; yes?: boolean },
  io: Io,
): Promise<number> {
  await notRunning(dir, "coding it");
  const codebook = await oneCodebook(flags.codebook, "code");
  const store = await runAt(dir);
  // The plan's own codebook is coded by the plan's coder, the one its objectors acted on, so
  // worlds in one measure aren't coded by different models.
  const planned = store.frozen.plan.norms?.coder;
  const ours =
    planned !== undefined &&
    store.frozen.codebook !== undefined &&
    codebookId(store.frozen.codebook) === codebookId(codebook);
  let model: Model;
  if (ours && flags.model === undefined) {
    model = modelFor(planned, io.env);
  } else {
    model = modelFrom(flags, io, "code").model;
    if (ours && model.name !== planned.name) {
      throw new Stop(
        `The plan codes people's words with ${planned.name}, so its codebook is coded by that model only. Leave out --model.`,
      );
    }
  }
  const done = new Set(
    store.codes
      .filter((each) => each.codebook === codebookId(codebook))
      .map((each) => each.eventId),
  );
  const waiting = itemsToCode(store, codebook).filter((item) => !done.has(item.eventId));
  if (codebook.placeholder) {
    io.out(`warning: ${codebookId(codebook)} is a placeholder codebook, for trying the parts.`);
  }
  if (!flags.yes) {
    io.out(
      `${dir}: would code ${waiting.length} items with ${model.name}, one call each. Add --yes to go ahead.`,
    );
    return 0;
  }
  // What was coded is written even if a call fails partway, so a run again only fills in.
  const made = await codeRun({ store, codebook, model }).finally(() => writeRun(store, dir));
  const unclear = made.filter((each) => each.unclear).length;
  io.out(`${dir}: coded ${made.length} items with ${codebookId(codebook)}, ${unclear} unclear.`);
  return 0;
}

async function drawSample(
  dir: string,
  flags: { codebook?: string[]; n?: string; out?: string; seed?: string },
  io: Io,
): Promise<number> {
  if (!flags.out) throw new Stop("sample needs --out <file>, the CSV to write.");
  const n = Number(flags.n ?? "100");
  if (!Number.isInteger(n) || n < 1) throw new Stop("--n is how many items, a whole number.");
  const codebook = await oneCodebook(flags.codebook, "sample");
  const store = await runAt(dir);
  const seed = flags.seed === undefined ? store.frozen.plan.seed : Number(flags.seed);
  const { rows, note } = sample({ store, codebook, n, seed });
  await writeFile(flags.out, sampleCsv(rows));
  if (note) io.out(note);
  io.out(`Wrote ${rows.length} items to ${flags.out}. Two people fill in coderA and coderB.`);
  return 0;
}

async function agree(
  dir: string,
  flags: { codebook?: string[]; sample?: string },
  io: Io,
): Promise<number> {
  if (!flags.sample) throw new Stop("agreement needs --sample <file>, the filled CSV.");
  const codebook = await oneCodebook(flags.codebook, "agreement");
  const store = await runAt(dir);
  const text = await readFile(flags.sample, "utf8").catch(() => {
    throw new Stop(`There's no sample at ${flags.sample}.`);
  });
  const made = agreement({ store, codebook, filled: parseSample(text) });
  const { blank, unknown, notInRun } = made.left;
  const show = (value: number | null) => (value === null ? "-" : value.toFixed(2));
  io.out(
    `${made.items} items coded by both people (left out: ${blank} blank, ${unknown} with a code the codebook doesn't have, ${notInRun} not in the run)`,
  );
  const cells = [
    ["", "kappa", "agreed"],
    ["A and B", show(made.aB), show(made.raw.aB)],
    ["model and A", show(made.modelA), show(made.raw.modelA)],
    ["model and B", show(made.modelB), show(made.raw.modelB)],
    ["model, where A and B agree", show(made.modelConsensus), ""],
  ];
  const widths = [0, 1, 2].map((column) =>
    Math.max(...cells.map((row) => (row[column] ?? "").length)),
  );
  for (const row of cells) {
    io.out(
      row
        .map((cell, column) => cell.padEnd(widths[column] ?? 0))
        .join("  ")
        .trimEnd(),
    );
  }
  if (made.warning) io.out(`warning: ${made.warning}`);
  return 0;
}

async function check(
  dir: string,
  flags: { model?: string; "base-url"?: string; yes?: boolean },
  io: Io,
): Promise<number> {
  await notRunning(dir, "checking it");
  const store = await runAt(dir);
  const picked = modelFrom(flags, io, "check");
  const { ref } = picked;
  // The free check sends every act to a person, so the review queue can be tried for nothing. A
  // real checker is shown the categories as they are.
  const model =
    flags.model === "script"
      ? scriptedModel(() => JSON.stringify({ code: "borderline", why: "A scripted answer." }))
      : picked.model;
  // Before the count, so a dry run says what --yes would.
  refuseSameFamily(store, ref);
  const acts = toCheck(store, model.name);
  const toJudge = acts.filter((act) => act.limits.length > 0).length;
  if (!flags.yes) {
    io.out(
      `${dir}: would check ${toJudge} acts with ${model.name}, one call each (${acts.length - toJudge} have no soft limits). Add --yes to go ahead.`,
    );
    return 0;
  }
  // What was checked is written even if a call fails partway, so a run again only fills in.
  const { checks, noneToCheck } = await checkRun({ store, model, modelRef: ref }).finally(() =>
    writeRun(store, dir),
  );
  const review = join(dir, "review.csv");
  // A person may have started deciding: what they decided is kept.
  const existing = await readFile(review, "utf8").catch(() => "");
  await writeFile(review, reviewCsv(store.checks, store.decisions, existing));
  const score = scoreChecker(checks, noneToCheck);
  const share = (value: number | null) => (value === null ? "-" : value.toFixed(2));
  io.out(
    `${dir}: checked ${checks.length} acts, ${checks.filter((c) => c.verdict === "breach").length} breaches, ${checks.filter((c) => c.verdict === "borderline").length} borderline, ${checks.filter((c) => c.verdict === "unclear").length} unclear, ${noneToCheck} with no soft limits.`,
  );
  io.out(
    `seeded breaches: ${score.seeded}, caught ${score.caught} (recall ${share(score.recall)}). Of ${score.flagged} flagged, ${score.flaggedSeeded} were seeded.`,
  );
  io.out(`For a person to decide: ${join(dir, "review.csv")}`);
  return 0;
}

async function admin(flags: { runs?: string; port?: string }, io: Io): Promise<number> {
  const root = flags.runs ?? "runs";
  const folder = await stat(root).catch(() => null);
  if (!folder?.isDirectory()) {
    throw new Stop(`${root} isn't a folder. Give --runs the folder your run folders are in.`);
  }
  const given = flags.port ?? "5190";
  const port = Number(given);
  if (!/^\d+$/.test(given) || port > 65535) throw new Stop("--port is a number up to 65535.");
  const server = await startAdmin({ root, port }).catch((error: Error) => {
    throw new Stop(error.message);
  });
  io.out(`The admin app is at ${server.url} (on this computer only). Ctrl-c stops it.`);
  if (!server.built) {
    io.out("It isn't built yet: run pnpm --filter @long-commons/admin build, then reload.");
  }
  // Until stopped: by the caller, or by ctrl-c.
  await new Promise<void>((done) => {
    if (io.signal) {
      if (io.signal.aborted) done();
      io.signal.addEventListener("abort", () => done(), { once: true });
    } else {
      process.once("SIGINT", () => done());
      process.once("SIGTERM", () => done());
    }
  });
  await server.close();
  return 0;
}

async function sync(dir: string, flags: { "platform-url"?: string }, io: Io): Promise<number> {
  await notRunning(dir, "syncing it");
  const store = await runAt(dir);
  if (store.frozen.plan.community.platform === "fake") {
    throw new Stop(
      "This run was on the in-memory fake platform, which is gone, so there's nothing to read again.",
    );
  }
  const client = connect(store.frozen, flags, io, "sync");
  const { worlds, withdrawn, wiped, samples } = await syncRun({ store, client, dir });
  io.out(
    `${dir}: read ${worlds} worlds again. ${withdrawn.length} withdrew since, and ${wiped} items were removed.`,
  );
  if (withdrawn.length > 0 || wiped > 0) {
    io.out(
      "Their words have left the record, codes, checks, model calls, proposals and review.csv.",
    );
  }
  for (const sample of samples) {
    io.out(
      `A sample held words that are gone now: ${sample}. Draw it again, or delete those rows.`,
    );
  }
  io.out("Any copy made outside this folder, such as an earlier export, is the lab's to delete.");
  io.out("The run's measures are kept as they were: counts already made stay.");
  return 0;
}

async function exportRuns(runs: string[], flags: { out?: string }, io: Io): Promise<number> {
  if (!flags.out) throw new Stop("export needs --out <dir>, a folder to write the tables to.");
  for (const dir of runs) {
    const store = await runAt(dir);
    if (store.worlds.some((world) => (world.mode ?? "simulated") !== "simulated")) {
      io.out(
        `note: ${dir} had people in it. If anyone may have withdrawn since, sync it before exporting.`,
      );
    }
  }
  const { tables, withheld } = await exportLine({ runs, out: flags.out });
  const width = Math.max(...tables.map((each) => each.name.length));
  for (const each of tables) io.out(`${each.name.padEnd(width)}  ${each.rows} rows`);
  if (withheld > 0) {
    io.out(`${withheld} rows' words were withheld, as the plan's export.words says.`);
  }
  io.out(`Wrote ${join(flags.out, "codebook.md")}, which says what every column means.`);
  return 0;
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
        codebook: { type: "string", multiple: true },
        model: { type: "string" },
        "base-url": { type: "string" },
        translator: { type: "string" },
        "content-check": { type: "string" },
        runs: { type: "string" },
        port: { type: "string" },
        yes: { type: "boolean" },
        service: { type: "boolean" },
        made: { type: "string" },
        "made-nothing": { type: "boolean" },
        "answer-only": { type: "boolean" },
        alert: { type: "string" },
        "quiet-minutes": { type: "string" },
        line: { type: "boolean" },
        world: { type: "string" },
        resident: { type: "string" },
        why: { type: "string" },
        by: { type: "string" },
        n: { type: "string" },
        sample: { type: "string" },
        seed: { type: "string" },
      },
    });
    const [command, target] = positionals;
    if (command === "admin") return await admin(values, io);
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
      case "live":
        return await live(target, values, io);
      case "launch":
        return await launch(target, values, io);
      case "resume":
        return await resume(target, values, io);
      case "status":
        return await status(target, values, io);
      case "pause":
      case "unpause":
        return await switches(command, target, undefined, values, io);
      case "budget":
        return await switches("budget", target, positionals[2], values, io);
      case "sweep":
        return await sweep(target, values, io);
      case "code":
        return await code(target, values, io);
      case "sample":
        return await drawSample(target, values, io);
      case "agreement":
        return await agree(target, values, io);
      case "check":
        return await check(target, values, io);
      case "sync":
        return await sync(target, values, io);
      case "export":
        return await exportRuns(positionals.slice(1), values, io);
      case "measure": {
        const store = await readRun(target).catch(() => {
          throw new Stop(`${target} isn't a run folder.`);
        });
        const codebooks = await Promise.all((values.codebook ?? []).map(readCodebook));
        await measure(store, target, io, codebooks);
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
  const stop = new AbortController();
  // Only a real-time run finishes up when stopped. Every other command ends at once, as usual.
  if (["live", "launch", "resume"].includes(process.argv[2] ?? "")) {
    process.once("SIGINT", () => {
      console.error(
        "Stopping after the turn in hand. Ctrl-c again ends it now, with nothing written.",
      );
      stop.abort();
    });
  }
  process.exitCode = await main(process.argv.slice(2), {
    signal: stop.signal,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    env: process.env,
  });
}
