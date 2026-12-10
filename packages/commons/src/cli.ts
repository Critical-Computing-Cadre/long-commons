import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type CommonsClient, CommonsRefusal, createCommonsClient } from "@long-commons/contract";
import { applyAppRole, type Connection, createDb, runMigrations } from "@long-commons/db";
import { createFakePlatform } from "@long-commons/fake-platform";
import { AccountProblem } from "./accounts/index.ts";
import { writeReviewCsv } from "./admin/review.ts";
import { startAdmin } from "./admin/serve.ts";
import { trustedProxiesFrom } from "./admin/signin.ts";
import { exportLine } from "./export/export.ts";
import { type ContentCheck, modelContentCheck } from "./gate/content.ts";
import { busyJobs, busyReport, groupBusy } from "./hosting/busy.ts";
import { agreement, parseSample, sample, sampleCsv } from "./judge/agreement.ts";
import { checkRun, refuseSameFamily, scoreChecker, toCheck } from "./judge/check.ts";
import { codeRun, itemsToCode } from "./judge/code.ts";
import { type CodebookFile, codebookId, readCodebook } from "./judge/codebook.ts";
import { judgeModel } from "./judge/models.ts";
import { scriptedModel } from "./judge/scripted.ts";
import { scriptedTranslator } from "./judge/translate.ts";
import { labCommand } from "./lab-commands.ts";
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
import { loadHostPrices, type Role } from "./paying/index.ts";
import { carriedFile, writeRunFolder } from "./place/copy.ts";
import { LabRefused } from "./place/database.ts";
import { folderPlace } from "./place/folder.ts";
import { closePlaces, openConnection, openPlace, PlaceProblem } from "./place/open.ts";
import type { RunPlace } from "./place/place.ts";
import { folderShelf } from "./place/shelf.ts";
import { type FrozenPlan, loadPlan, PlanProblems, playedByScript } from "./plan/load.ts";
import type { ModelRef } from "./plan/schema.ts";
import { formatTable, table } from "./plan/table.ts";
import { warnings } from "./plan/warnings.ts";
import { remote } from "./remote/commands.ts";
import { SendProblem } from "./remote/folder.ts";
import { sealer } from "./secrets/index.ts";
import { type RunStore, RunStore as Store } from "./store.ts";
import { loadSweep, points, runSweep } from "./sweep/sweep.ts";
import { controlProblem, pricesMissing } from "./worlds/checks.ts";
import { type ControlChange, changeControls } from "./worlds/controls.ts";
import { runLive } from "./worlds/live.ts";
import { type Minds, RunStopped, readRecord, runLine } from "./worlds/manager.ts";
import { NO_HUMAN_WORLDS, prepareRun, resumeRun, startRun, Unsure } from "./worlds/runner.ts";
import { hasState, readState, saveState } from "./worlds/state.ts";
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

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  env: Record<string, string | undefined>;
  /** Stops a real-time run after the turn in hand. Ctrl-c, from a terminal. */
  signal?: AbortSignal;
  /** How `status` reaches a webhook, and a command reaches a real platform. The global fetch unless a test says. */
  fetch?: typeof globalThis.fetch;
  /** How `--to --wait` waits between polls and retries. A real wait unless a test says. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Where a run's models come from, when its caller pays for them (the runs worker, with a lab's
   * keys). Left out, a model comes from the environment's keys.
   */
  models?: (ref: ModelRef, role: Role) => Model;
  /**
   * The database connection a command keeps its run on, when its caller gives one: the runs worker
   * gives each run it holds its own, so one run's end never closes another's. Left out, it's the
   * process's own, for DATABASE_URL.
   */
  conn?: Connection;
  /**
   * How to carry on a run stopped early, when its caller isn't the command line: the runs worker
   * points to Carry on on the run's page. Left out, it's `commons resume`.
   */
  carryOn?: string;
}

/** The model a ref names, from the caller if it gives models, else from the environment. */
function modelOf(ref: ModelRef, role: Role, io: Io): Model {
  return io.models?.(ref, role) ?? modelFor(ref, io.env);
}

const USAGE = `With DATABASE_URL set, a run named without a slash (who-1) is kept in the database,
and one with a slash (./who-1, runs/who-1) is a folder. Without it, every run is a folder.

Commands:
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
  hosting busy [--json]           Whether anything is going, for sleep and deploys. Exits 0 when
                                  nothing is, 10 when a launched run is, 11 when only a
                                  simulation or sweep is. Needs DATABASE_URL
  admin [--runs <dir>] [--port 5190]
      [--listen 127.0.0.1]
      [--allow-host <host:port>]  Open the admin app on this computer: the runs, a line view,
                                  mandates, the review queue, and a plan's table. With
                                  DATABASE_URL set, it shows the database's runs
  import <dir> [--as <name>]      Copy a run folder into the database DATABASE_URL names
  worker                          Run the simulations and sweeps labs ask for in the admin app,
                                  one at a time, with scripted minds. Stops at once on ctrl-c or
                                  SIGTERM, and the job in hand is taken again by the next worker
  worker --runs                   Hold every run labs launch from the admin app, each with its
                                  lab's grant and keys, for as long as it goes. On SIGTERM each
                                  finishes its turn, and the next runs worker resumes it.
  db migrate                      Bring the database up to date, as DATABASE_OWNER_URL, and set
                                  out what commons_app can do (COMMONS_APP_PASSWORD makes it)
  --lab <lab>                     Which lab a database run is in, on any command that names one.
                                  COMMONS_LAB says it once. Without either: the only lab, or local
                                  while there are none
  lab setup --slug <lab> --name <name> --email <email> --person <name>
      [--adopt-local | --leave-local]
                                  Make an approved lab and its first owner, and print the owner's
                                  password once. --adopt-local moves the runs made before there
                                  were labs into it (as DATABASE_OWNER_URL)
  lab adopt-local <lab>           Move the runs from before there were labs into a lab that's
                                  there already (as DATABASE_OWNER_URL)
  lab add <lab> --email <email> --person <name> [--role owner|editor|viewer]
                                  Add someone to a lab, making their account if it's new
  lab list                        Every lab, and whether it's approved
  lab approve|suspend|reinstate <lab>
                                  A suspended lab's runs stop at their next save
  account reset-password <email>  Print a new password once, and sign them out everywhere
  account operator <email> [--off]
                                  Let them approve labs on the Operator page, or stop it
  measure <dir>                   Print a run's measures again from its folder. With
      [--codebook <file>]...      a codebook, its codes count in place of known lines
  code <dir> --codebook <file>    Code a run's words with a model, into codes.jsonl
      --model <model> [--yes]     script, anthropic:<name>, or openai-compatible:<name> with
      [--base-url <url>]          --base-url. Without --yes it only says how many calls it'd make
  sample <dir> --codebook <file>  Draw items for two people to code, into a CSV
      --out <file> [--n 100]
  agreement <dir> --codebook <f>  Kappa between the two people and the model, from a filled
      --sample <file>             sample
  end <run> [--yes]               Close every world of a run for good, and measure it. Without
      [--platform-url <url>]      --yes it only lists the worlds it would close
  sync <dir> [--platform-url <url>]
                                  Read a finished run's record again, so late withdrawals reach
                                  every copy it kept. Do it before an export
  export <dir>... --out <dir>     One set of tables for a line, from its run folders, with a
                                  codebook. People's words go out only as the plan allows
  export <run> --folder <dir>     Write a run, from the database or a folder, as a run folder
  check <dir> --model <model>     Judge residents' acts against their soft limits, with a model
      [--yes] [--base-url <url>]  of another family. Writes checks.jsonl and review.csv
  sweep <sweep> --out <dir>       Run a norms line's plan at every point of a grid, with scripted
      [--platform-url <url>]      minds, and write one table of where each world ended up

Sending to a hosted Long Commons, with a lab's token in COMMONS_TOKEN:
  sweep <sweep> --to <url>        Upload the sweep's folder and ask for a sweep of it. With --wait,
      [--wait] [--out <dir>]      follow it to the end, and write its files (steady.csv among
      [--json]                    them) into a folder that isn't there yet
  simulate <plan> --to <url>      The same for a simulation, as the run <run> on the service.
      --out <run> [--wait]        With --wait, name the run's measures and where to read them
      [--json]
  launch <plan> --to <url>        Upload, and print the sign-off, refusals first. With --yes
      --out <run> [--yes]         (and an owner's token), launch it and print its page. It
      [--json]                    doesn't wait: Stop, End and its questions are in the app
  --json                          Print one JSON object at the end, and nothing else on stdout`;

/** The flags that mean something only to a run here, refused with --to. */
const LOCAL_ONLY = ["minds", "platform-url", "service", "translator", "content-check"] as const;

/** A reason to stop that is the researcher's to fix, not a bug. */
class Stop extends Error {}

/** `hosting busy`: prints what is going and exits with the code sleep and deploys read. */
async function hostingBusy(flags: { json?: boolean }, io: Io): Promise<number> {
  const rows = await busyJobs(await openConnection(io.env));
  if (flags.json) {
    io.out(JSON.stringify(groupBusy(rows)));
    return busyReport(rows).code;
  }
  const report = busyReport(rows);
  for (const line of report.lines) io.out(line);
  return report.code;
}

/** Things worth knowing about a plan that don't stop it running. */

/** Computes a run's measures, writes them into its folder, and prints the comparison by arm. */
async function measure(
  store: RunStore,
  place: RunPlace,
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
  await place.writeText("measures/participation.csv", toCsv(rows));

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
    await place.writeText("measures/steering.csv", steeringCsv(votes));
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
    await place.writeText("measures/responses.csv", responsesCsv(rows));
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
    await place.writeText("measures/norms.csv", normsCsv(normRowsOf));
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
    await place.writeText("measures/persistence.csv", persistenceCsv(rows));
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
    await place.writeText("measures/refusals.csv", refusalsCsv(refused));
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
  command: "simulate" | "live" | "launch" | "resume" | "sync" | "end",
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
  return createCommonsClient({
    baseUrl,
    grant,
    ...(io.fetch ? { fetch: (request: Request) => io.fetch?.(request) as Promise<Response> } : {}),
  });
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
      const found = judgeModel(flags.translator, flags["base-url"], io, "content");
      if (!found)
        throw new Stop(
          "--translator is script, anthropic:<name>, or openai-compatible:<name> with --base-url.",
        );
      translator = found.model;
    }
  }
  const out = flags.out;
  // Before the run, not after it: a run with models is paid for.
  const place = await placeFor(out, io);
  // A lab waiting for approval, or suspended, starts and continues nothing (ADR 29).
  await place.mayRun?.();
  if (place.kind === "database" && (await place.exists())) {
    throw new Stop(`${out} already holds a run. Give another name.`);
  }
  if (place.kind === "folder") {
    await mkdir(out, { recursive: true }).catch(() => {
      throw new Stop(`--out ${out} can't be made into a folder.`);
    });
  }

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
      resident: modelMind(modelOf(residents.model, "residents", io), store),
      standIn: modelMind(modelOf(standIns.model, "residents", io), store),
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
  await place.save(store);
  io.out(`Run written to ${out}`);
  io.out("");
  if (code !== 0) {
    io.out("This run stopped early. The numbers below include a world that didn't finish.");
  }
  await measure(store, place, io);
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
  const place = await placeFor(out, io);
  // A lab waiting for approval, or suspended, starts and continues nothing (ADR 29).
  await place.mayRun?.();
  if (place.kind === "folder") {
    await mkdir(out, { recursive: true }).catch(() => {
      throw new Stop(`--out ${out} can't be made into a folder.`);
    });
  }
  const client = connect(frozen, flags, io, "live");
  const content = contentFrom(frozen, flags, io, store, "live");
  const guarded = safety(frozen, flags, io);
  let resident = plainScript();
  if (mindsFlag === "model") {
    if (!frozen.residents.model)
      throw new Stop("--minds model needs a model in the residents file.");
    resident = modelMind(modelOf(frozen.residents.model, "residents", io), store);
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
      place,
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
    await place.save(store);
    const made = store.worlds.map((world) => `${world.key} (${world.worldId})`).join(", ");
    throw new Stop(
      `The run stopped while setting up: ${why}\nThese worlds were made and are still on the platform: ${made}\nWhat was collected is in ${out}.`,
    );
  }
  await place.save(store);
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
    io.out(carryOn(frozen, out, io));
  }
  await measure(store, place, io);
  return result.stillOpen.length > 0 || result.lost.length > 0 ? 1 : 0;
}

export { playedByScript };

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
  if (playedByScript(frozen)) {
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
  return modelMind(modelOf(frozen.residents.model, "residents", io), store);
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
async function notRunning(place: RunPlace, command: string): Promise<void> {
  const who = await place.holder();
  if (who !== null) {
    throw new Stop(
      `${place.name} is still running (${who}). Wait for it to finish, or stop it, before ${command}.`,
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
  place: RunPlace,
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
    io.out(carryOn(frozen, place.name, io));
    return 1;
  }
  io.out(`Run written to ${place.name}`);
  await measure(await place.read(), place, io);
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
    const [missing] = pricesMissing(frozen, flags);
    if (missing !== undefined) {
      throw new Stop(`${missing} has no price in the plan, and budgets are in dollars.`);
    }
  }
  const coder = plan.norms?.coder;
  return {
    ...(plan.checker
      ? {
          checker: {
            model: modelOf(plan.checker.model, "checker", io),
            modelRef: plan.checker.model,
            everyMinutes: plan.checker.everyMinutes,
          },
        }
      : {}),
    // A norms line's human worlds code people's words as the run goes.
    ...(coder && frozen.codebook && plan.copies.human > 0
      ? { coder: { model: modelOf(coder, "coder", io), codebook: frozen.codebook } }
      : {}),
  };
}

/** How to carry a stopped run on: `resume`, except on the fake platform, whose worlds are gone. */
function carryOn(frozen: FrozenPlan, dir: string, io: Io): string {
  if (frozen.plan.community.platform === "fake") {
    return "The fake platform's worlds ended with this process, so this run can't be carried on.";
  }
  return io.carryOn ?? `To carry on: commons resume ${dir}`;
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
  if (rows.length === 0) throw new Stop(NO_HUMAN_WORLDS);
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
  const place = await placeFor(flags.out, io);
  // A lab waiting for approval, or suspended, starts and continues nothing (ADR 29).
  await place.mayRun?.();
  const out = place.kind === "folder" ? resolve(flags.out) : flags.out;
  if (flags.service) {
    await prepareRun({ frozen, store, place, mode: "human", flags: carried(flags) }).catch(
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
    // A run in the database is found by its name only with DATABASE_URL.
    const keys = place.kind === "database" ? "DATABASE_URL, COMMONS_GRANT" : "COMMONS_GRANT";
    io.out(`Put ${keys} and the model keys in /etc/long-commons/commons.env, then:`);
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
      place,
      mode: "human",
      flags: carried(flags),
      minds: { resident },
      ...guarded,
      ...(content ? { content } : {}),
      ...reporting(io),
    });
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new Stop(`${why}\nWhat was made is in ${out}. ${carryOn(frozen, out, io)}`);
  }
  return ended(done, place, io, frozen);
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
  const place = await placeFor(dir, io);
  // A lab waiting for approval, or suspended, starts and continues nothing (ADR 29).
  await place.mayRun?.();
  if (!(await hasState(place))) {
    throw new Stop(`${dir} has no state.json, so it isn't a run made by launch or live.`);
  }
  const { frozen } = await runAt(place);
  // The run carries on as it was started: a flag left out is the one it was given then.
  const saved = (await readState(place)).flags ?? {};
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
      place,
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
    return await ended(done, place, io, frozen);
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

/**
 * Closes every world a run opened and hasn't closed, for good, and measures the run. A world the
 * platform says is closed already counts as closed. Without --yes it only lists them.
 */
async function end(
  dir: string,
  flags: { yes?: boolean; "platform-url"?: string },
  io: Io,
): Promise<number> {
  const place = await placeFor(dir, io);
  if (!(await hasState(place))) {
    throw new Stop(`${dir} has no state.json, so it isn't a run made by launch or live.`);
  }
  await notRunning(place, "ending it");
  const store = await runAt(place);
  const state = await readState(place);
  // The run's own platform address, as resume uses, unless one is given.
  const platformUrl = flags["platform-url"] ?? state.flags?.["platform-url"];
  const client = connect(
    store.frozen,
    platformUrl === undefined ? {} : { "platform-url": platformUrl },
    io,
    "end",
  );
  const open: { key: string; worldId: string }[] = [];
  for (const [key, { worldId }] of Object.entries(state.worlds)) {
    if (state.seen?.[key]?.state === "closed") continue;
    const world = await client.readWorld(worldId).catch((error: Error) => {
      throw new Stop(`${key} couldn't be read from the platform: ${error.message}`);
    });
    if (world.state === "closed") {
      state.seen = { ...state.seen, [key]: { state: "closed", now: world.now } };
    } else open.push({ key, worldId });
  }
  if (!flags.yes) {
    if (open.length === 0) io.out("Every world of this run is closed already.");
    else {
      io.out(
        `These worlds are open, and would be closed for good: ${open.map((o) => o.key).join(", ")}`,
      );
    }
    io.out("To close them, run this again with --yes.");
    return 0;
  }
  // Held for the writes, so a process that starts meanwhile finds the run taken.
  const release = await place.lock().catch((error: Error) => {
    throw new Stop(error.message);
  });
  try {
    for (const { key, worldId } of open) {
      const closed = await client.closeWorld(worldId).catch(async (error: unknown) => {
        // Closed in the meantime, or by someone else: closed all the same.
        if (error instanceof CommonsRefusal && error.code === "world-closed") {
          return client.readWorld(worldId);
        }
        const why = error instanceof Error ? error.message : String(error);
        throw new Stop(`${key} couldn't be closed (${why}). Run end again to close the rest.`);
      });
      state.seen = { ...state.seen, [key]: { state: "closed", now: closed.now } };
      await saveState(place, state);
      // What happened up to the close is kept in the record.
      await readRecord(client, store, worldId);
      await place.save(store);
      io.out(`${key}: closed`);
    }
    state.finished = true;
    await saveState(place, state);
  } finally {
    await release();
  }
  io.out(`Run written to ${place.name}`);
  await measure(await place.read(), place, io);
  return 0;
}

async function status(
  dir: string,
  flags: { alert?: string; "quiet-minutes"?: string },
  io: Io,
): Promise<number> {
  const quiet = flags["quiet-minutes"] ?? "30";
  if (!/^\d+$/.test(quiet)) throw new Stop("--quiet-minutes is a whole number of minutes.");
  const place = await placeFor(dir, io);
  const found = await health(place, { now: new Date(), quietMinutes: Number(quiet) }).catch(
    (error: Error) => {
      throw new Stop(error.message);
    },
  );
  const name = basename(resolve(dir));
  const line = `${name}: ${describe(found)}`;
  io.out(line);
  // A run whose folder holds only its state (a service not started) has nothing more to say.
  const said = await notices(place).catch(() => []);
  for (const each of said) io.out(`${name}: ${each.text}`);
  const healthy = found.state === "running" || found.state === "finished";
  if (flags.alert) {
    const fresh = await unposted(place, said);
    const lines = [...(healthy ? [] : [line]), ...fresh.map((each) => `${name}: ${each.text}`)];
    if (lines.length > 0) {
      await alert(flags.alert, lines.join("\n"), io.fetch ?? globalThis.fetch);
      await markPosted(place, fresh);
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
  const place = await placeFor(dir, io);
  if (!(await hasState(place))) {
    throw new Stop(`${dir} has no state.json, so it isn't a run made by launch or live.`);
  }
  const { frozen } = await runAt(place);
  const state = await readState(place);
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
  let level: ControlChange["level"] = "line";
  let target = "";
  if (flags.world !== undefined) {
    level = "world";
    target = flags.world;
  } else if (flags.resident !== undefined) {
    level = "resident";
    target = flags.resident;
  }
  const dollars = command === "budget" ? Number(amount ?? Number.NaN) : undefined;
  const problem = controlProblem(frozen, state, {
    what: command,
    level,
    target,
    ...(dollars !== undefined ? { dollars } : {}),
  });
  if (problem !== null) throw new Stop(problem);
  await changeControls(place, {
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

/**
 * Works the jobs labs ask for until it's told to stop (ADR 30). With --runs, holds the runs labs
 * launch from the app instead, each until it ends.
 */
async function worker(args: string[], io: Io): Promise<number> {
  if (args.some((arg) => arg !== "--runs")) throw new Stop(USAGE);
  if (!io.env.DATABASE_URL) {
    throw new Stop("commons worker needs DATABASE_URL: jobs are kept in the database.");
  }
  const conn = await openConnection(io.env).catch((error: unknown) => {
    if (error instanceof PlaceProblem) throw new Stop(error.message);
    throw error;
  });
  if (args.includes("--runs")) {
    // The check is made. The runs worker keeps its own pool and each run its own, so this one is
    // let go: hosting counts no other connection for it.
    await closePlaces();
    return runsWorker(io.env.DATABASE_URL, io);
  }
  const { runWorker } = await import("./jobs/worker.ts");
  io.out("Worker started. Waiting for jobs.");
  await runWorker({
    conn,
    env: io.env,
    command: runCommand,
    signal: io.signal ?? new AbortController().signal,
    log: io.err,
  });
  return 0;
}

/** Holds every launched run it can take, each with its lab's grant and keys, until stopped. */
async function runsWorker(url: string, io: Io): Promise<number> {
  if (!sealer(io.env)) {
    throw new Stop(
      "commons worker --runs needs COMMONS_SECRET_KEY: a lab's grant and keys are sealed with it.",
    );
  }
  const hostPrices = await loadHostPrices(io.env).catch((error: Error) => {
    throw new Stop(error.message);
  });
  const { runRuns, maxRuns, MAX_RUNS_PROBLEM } = await import("./jobs/runs.ts");
  const most = maxRuns(io.env);
  if (most === null) throw new Stop(MAX_RUNS_PROBLEM);
  // A pool of its own: each run it holds keeps one connection here for its job's lock.
  const conn = createDb(url, { poolSize: most + 5 });
  io.out("Runs worker started. Waiting for launched runs.");
  try {
    await runRuns({
      conn,
      env: io.env,
      command: runCommand,
      signal: io.signal ?? new AbortController().signal,
      log: io.err,
      hostPrices,
    });
  } finally {
    await conn.close();
  }
  io.out("Runs worker stopped. The runs it held are left running, for the next runs worker.");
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
    const found = judgeModel(flag, flags["base-url"], io, "content");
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
  return modelContentCheck({
    model: modelOf(asked.model, "content", io),
    policy,
    calls: store.calls,
  });
}

/**
 * Where a run named on the command line is kept: with DATABASE_URL set, a bare name is a run in
 * the database, and anything with a slash is a folder (ADR 28).
 */
async function placeFor(name: string, io: Io): Promise<RunPlace> {
  return openPlace(name, io.env, io.conn).catch((error: unknown) => {
    if (error instanceof PlaceProblem) throw new Stop(error.message);
    throw error;
  });
}

/** Reads a run, or says it isn't one. */
async function runAt(place: RunPlace): Promise<RunStore> {
  return place.read().catch(() => {
    throw new Stop(
      place.kind === "folder"
        ? `${place.name} isn't a run folder.`
        : `There's no run ${place.name}.`,
    );
  });
}

/** The model a command's flags name, or a stop that says what they can name. */
function modelFrom(
  flags: { model?: string; "base-url"?: string },
  io: Io,
  command: string,
): NonNullable<ReturnType<typeof judgeModel>> {
  if (!flags.model) throw new Stop(`${command} needs --model.`);
  const found = judgeModel(
    flags.model,
    flags["base-url"],
    io,
    command === "code" ? "coder" : "checker",
  );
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
  const place = await placeFor(dir, io);
  await notRunning(place, "coding it");
  const codebook = await oneCodebook(flags.codebook, "code");
  const store = await runAt(place);
  // The plan's own codebook is coded by the plan's coder, the one its objectors acted on, so
  // worlds in one measure aren't coded by different models.
  const planned = store.frozen.plan.norms?.coder;
  const ours =
    planned !== undefined &&
    store.frozen.codebook !== undefined &&
    codebookId(store.frozen.codebook) === codebookId(codebook);
  let model: Model;
  if (ours && flags.model === undefined) {
    model = modelOf(planned, "coder", io);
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
  const made = await codeRun({ store, codebook, model }).finally(() => place.save(store));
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
  const store = await runAt(await placeFor(dir, io));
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
  const store = await runAt(await placeFor(dir, io));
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
  const place = await placeFor(dir, io);
  await notRunning(place, "checking it");
  const store = await runAt(place);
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
    place.save(store),
  );
  // A person may have started deciding: what they decided is kept.
  await writeReviewCsv(place, store);
  const score = scoreChecker(checks, noneToCheck);
  const share = (value: number | null) => (value === null ? "-" : value.toFixed(2));
  io.out(
    `${dir}: checked ${checks.length} acts, ${checks.filter((c) => c.verdict === "breach").length} breaches, ${checks.filter((c) => c.verdict === "borderline").length} borderline, ${checks.filter((c) => c.verdict === "unclear").length} unclear, ${noneToCheck} with no soft limits.`,
  );
  io.out(
    `seeded breaches: ${score.seeded}, caught ${score.caught} (recall ${share(score.recall)}). Of ${score.flagged} flagged, ${score.flaggedSeeded} were seeded.`,
  );
  io.out(
    place.handEdits
      ? `For a person to decide: ${join(dir, "review.csv")}`
      : "For a person to decide: the review queue in the admin app.",
  );
  return 0;
}

async function admin(
  flags: { runs?: string; port?: string; listen?: string; "allow-host"?: string[] },
  io: Io,
): Promise<number> {
  const database = io.env.DATABASE_URL !== undefined;
  const root = database ? "." : (flags.runs ?? "runs");
  if (!database) {
    const folder = await stat(root).catch(() => null);
    if (!folder?.isDirectory()) {
      throw new Stop(`${root} isn't a folder. Give --runs the folder your run folders are in.`);
    }
  }
  if (database && flags.runs !== undefined) {
    throw new Stop(
      "--runs is for run folders. With DATABASE_URL set, the admin app shows each lab's runs to its members.",
    );
  }
  // Over the database, people sign in and see their own labs' runs (ADR 29).
  const conn = database ? await openConnection(io.env) : null;
  const shelf = conn ? undefined : folderShelf(root);
  const given = flags.port ?? "5190";
  const port = Number(given);
  if (!/^\d+$/.test(given) || port > 65535) throw new Stop("--port is a number up to 65535.");
  const host = flags.listen ?? "127.0.0.1";
  const allowHosts = flags["allow-host"] ?? [];
  const hosted = io.env.HOSTED === "true";
  // Not hosted, no proxy is trusted, whatever the variable says.
  const proxies = hosted ? trustedProxiesFrom(io.env) : 0;
  if (proxies === null) {
    throw new Stop("COMMONS_TRUSTED_PROXIES is a whole number of proxies, from 1.");
  }
  const server = await startAdmin({
    ...(shelf ? { shelf } : {}),
    ...(conn ? { database: { conn, hosted, proxies } } : {}),
    root,
    port,
    host,
    allowHosts,
  }).catch((error: Error) => {
    throw new Stop(error.message);
  });
  io.out(
    host === "127.0.0.1"
      ? `The admin app is at ${server.url} (on this computer only). Ctrl-c stops it.`
      : `The admin app is listening on ${host}, port ${port}: open it as http://localhost:${port}/ through a tunnel or a private network. Ctrl-c stops it.`,
  );
  if (conn) io.out("People sign in with the accounts commons lab setup and commons lab add make.");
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

/** Copies a run folder into the database, under its own name or `--as`. */
async function importRun(folder: string, flags: { as?: string }, io: Io): Promise<number> {
  if (!io.env.DATABASE_URL)
    throw new Stop("import needs DATABASE_URL: it copies a run folder into the database.");
  const from = folderPlace(folder);
  if (!(await from.exists())) throw new Stop(`${folder} isn't a run folder.`);
  const name = flags.as ?? basename(resolve(folder));
  const to = await placeFor(name, io);
  if (to.kind !== "database") throw new Stop("--as is a name in the database, with no slash.");
  if (await to.exists())
    throw new Stop(`${name} is in the database already. Give --as another name.`);
  // The folder's decisions typed into review.csv come in as decisions, as reading the folder counts them.
  const store = await from.read();
  await to.save(store);
  for (const path of await from.listFiles("")) {
    if (!carriedFile(path)) continue;
    await to.writeText(path, (await from.readText(path)) ?? "");
  }
  io.out(`Imported ${folder} as ${name}.`);
  return 0;
}

/** Writes a run, from either place, as a run folder: everything it holds, so nothing is locked in. */
async function exportFolder(name: string, folder: string, io: Io): Promise<number> {
  const from = await placeFor(name, io);
  const store = await runAt(from);
  if (await folderPlace(folder).exists()) {
    throw new Stop(`${folder} holds a run already. Give --folder a new one.`);
  }
  await writeRunFolder(from, store, folder);
  io.out(`Wrote ${name} as the run folder ${folder}.`);
  return 0;
}

/** Brings the database up to date as its owner, and sets out what the app's login can do. */
async function migrateDatabase(io: Io): Promise<number> {
  const url = io.env.DATABASE_OWNER_URL;
  if (!url)
    throw new Stop(
      "db migrate needs DATABASE_OWNER_URL: the database's owner, who can change tables.",
    );
  const database = createDb(url);
  try {
    await runMigrations(database.db);
    const set = await applyAppRole(database.db, { password: io.env.COMMONS_APP_PASSWORD });
    io.out("The database is up to date.");
    io.out(
      set
        ? "Set out what the login commons_app can do."
        : "There's no login commons_app yet: give COMMONS_APP_PASSWORD to make it.",
    );
  } catch (error) {
    throw new Stop(
      `The database couldn't be updated: ${error instanceof Error ? error.message : error}`,
    );
  } finally {
    await database.close();
  }
  return 0;
}

async function sync(dir: string, flags: { "platform-url"?: string }, io: Io): Promise<number> {
  const place = await placeFor(dir, io);
  await notRunning(place, "syncing it");
  const store = await runAt(place);
  if (store.frozen.plan.community.platform === "fake") {
    throw new Stop(
      "This run was on the in-memory fake platform, which is gone, so there's nothing to read again.",
    );
  }
  const client = connect(store.frozen, flags, io, "sync");
  const { worlds, withdrawn, wiped, samples } = await syncRun({ store, client, place });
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

async function exportRuns(
  runs: string[],
  flags: { out?: string; folder?: string },
  io: Io,
): Promise<number> {
  if (flags.folder !== undefined) {
    const [only, ...others] = runs;
    if (!only || others.length > 0 || flags.out) {
      throw new Stop("export --folder <dir> writes one run as a run folder, without --out.");
    }
    return exportFolder(only, flags.folder, io);
  }
  if (!flags.out) throw new Stop("export needs --out <dir>, a folder to write the tables to.");
  const places: RunPlace[] = [];
  for (const dir of runs) {
    const place = await placeFor(dir, io);
    places.push(place);
    const store = await runAt(place);
    if (store.worlds.some((world) => (world.mode ?? "simulated") !== "simulated")) {
      io.out(
        `note: ${dir} had people in it. If anyone may have withdrawn since, sync it before exporting.`,
      );
    }
  }
  const { tables, withheld } = await exportLine({ runs: places, out: flags.out });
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
    return await command(argv, io);
  } finally {
    await closePlaces();
  }
}

/**
 * `main` without closing the process's connection at the end: for the worker, which runs one
 * command after another on it (ADR 30).
 */
export async function runCommand(argv: string[], io: Io): Promise<number> {
  return command(argv, io);
}

async function command(argv: string[], given: Io): Promise<number> {
  let io = given;
  try {
    // Before the flags are read: --runs is a folder's flag to admin, and a switch to worker.
    if (argv[0] === "worker") return await worker(argv.slice(1), io);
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
        listen: { type: "string" },
        "allow-host": { type: "string", multiple: true },
        as: { type: "string" },
        folder: { type: "string" },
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
        lab: { type: "string" },
        slug: { type: "string" },
        name: { type: "string" },
        email: { type: "string" },
        person: { type: "string" },
        role: { type: "string" },
        "adopt-local": { type: "boolean" },
        "leave-local": { type: "boolean" },
        off: { type: "boolean" },
        to: { type: "string" },
        wait: { type: "boolean" },
        json: { type: "boolean" },
      },
    });
    // --lab says which lab a database run is in, over COMMONS_LAB (ADR 29).
    if (values.lab !== undefined) io = { ...io, env: { ...io.env, COMMONS_LAB: values.lab } };
    const [command, target] = positionals;
    if (command === "lab" || command === "account") {
      await labCommand(command, positionals.slice(1), values, io.env, io.out);
      return 0;
    }
    if (command === "hosting") {
      if (target !== "busy") throw new Stop(USAGE);
      return await hostingBusy(values, io);
    }
    if (command === "admin") return await admin(values, io);
    if (command === "db" && target === "migrate") return await migrateDatabase(io);
    if (command === "import" && target) return await importRun(target, values, io);
    if (!command || !target) throw new Stop(USAGE);
    // --to sends the command to a hosted Long Commons, before anything is done here.
    if (values.to !== undefined) {
      if (command !== "simulate" && command !== "sweep" && command !== "launch") {
        throw new Stop(`--to is for simulate, sweep and launch.`);
      }
      for (const flag of LOCAL_ONLY) {
        if (values[flag] !== undefined) throw new Stop(`--${flag} isn't used with --to.`);
      }
      return await remote(command, target, values, io);
    }
    for (const flag of ["wait", "json"] as const) {
      if (values[flag] !== undefined) throw new Stop(`--${flag} is used with --to.`);
    }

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
      case "end":
        return await end(target, values, io);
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
        const place = await placeFor(target, io);
        const store = await runAt(place);
        const codebooks = await Promise.all((values.codebook ?? []).map(readCodebook));
        await measure(store, place, io, codebooks);
        return 0;
      }
      default:
        throw new Stop(USAGE);
    }
  } catch (error) {
    // With --to and --json, stdout is one object, so a refusal made here is { error } too.
    const asJson =
      argv.includes("--json") && argv.some((arg) => arg === "--to" || arg.startsWith("--to="));
    if (
      error instanceof Stop ||
      error instanceof PlanProblems ||
      error instanceof AccountProblem ||
      error instanceof PlaceProblem ||
      error instanceof LabRefused ||
      error instanceof SendProblem
    ) {
      if (asJson) io.out(JSON.stringify({ error: error.message }));
      else io.err(error.message);
      return 1;
    }
    // parseArgs complains about a flag it doesn't know.
    if (error instanceof TypeError && "code" in error) {
      if (asJson) io.out(JSON.stringify({ error: error.message }));
      else io.err(`${error.message}\n\n${USAGE}`);
      return 1;
    }
    throw error;
  }
}

if (import.meta.main) {
  const stop = new AbortController();
  // The runs worker lets each run it holds finish the turn in hand, then leaves it for the next.
  if (process.argv[2] === "worker" && process.argv.includes("--runs")) {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        console.error("Stopping after each run's turn in hand.");
        stop.abort();
      });
    }
  }
  // A worker stops at once, and its job is taken again: its lock goes with its connection.
  else if (process.argv[2] === "worker") {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        console.error("Worker stopped. The job in hand, if any, will be taken again.");
        process.exit(0);
      });
    }
  }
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
