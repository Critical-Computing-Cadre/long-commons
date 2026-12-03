import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { RecordEvent } from "@long-commons/contract";
import type { RunPlace } from "../place/place.ts";
import { PlanProblems } from "../plan/load.ts";
import type { RunStore, WorldRecord } from "../store.ts";
import { type Column, codebook, type Table, tableCsv } from "./columns.ts";

type Row = Record<string, unknown>;
type Words = "none" | "stand-ins" | "all";
export type Status = "shown" | "withheld" | "withdrawn" | "none";

const text = (name: string, about: string): Column<Row> => ({
  name,
  type: "text",
  about,
  get: (row) => row[name],
});
const typed =
  (type: Column<Row>["type"]) =>
  (name: string, about: string): Column<Row> => ({ name, type, about, get: (row) => row[name] });
const integer = typed("integer");
const number = typed("number");
const boolean = typed("boolean");
const time = typed("time");

/** What every row of every table starts with, so any table can be joined to its world. */
const LEAD: Column<Row>[] = [
  text("line", "The line: the study's name for this set of worlds."),
  text(
    "planVersion",
    "The version of the plan this world ran under: a hash of the plan and its files.",
  ),
  text("worldId", "The world, as its platform names it."),
  text(
    "worldKey",
    "The world, as the plan's table names it: arm, kind and copy, such as community-s2.",
  ),
  text("arm", "The arm: what the worlds of this line differ in."),
  integer("copy", "Which copy of its arm this world is, from 1."),
  integer(
    "batch",
    "Which batch of recruitment this human world was in, from 1. Blank for a simulated or live world.",
  ),
  text("mode", "simulated (stand-ins on a moved clock), live (short, real time), or human."),
];
const WORDS: Column<Row>[] = [
  text(
    "words",
    "What was written, when the plan's export.words allows it. Empty when withheld, withdrawn, or nothing was written.",
  ),
  text(
    "wordsStatus",
    "shown; withheld (the study's consent doesn't allow these words out); withdrawn (their writer left the study); or none.",
  ),
  boolean("shareable", "Whether this row's words may leave the lab."),
];

const table = (name: string, one: string, columns: Column<Row>[]): Table<Row> => ({
  name,
  one,
  columns: [...LEAD, ...columns],
});

/** Every table an export writes, in order. The codebook is written from these. */
export const TABLES: Table<Row>[] = [
  table("worlds", "One world of the line.", [
    integer("residents", "How many residents were seated in it."),
    integer("standIns", "How many stand-ins played its people, in a simulated world."),
    text("steering", "Who set its residents' limits: nobody, community or owner."),
    text("pairedWith", "For a world its owners steered: the world whose voted limits it took."),
    text("values", "Named values the platform's study read for this world, as JSON."),
    time("opensAt", "When it opened, by its own clock."),
    time("arrivalsCloseAt", "When arrivals closed."),
    time("closesAt", "When it closed."),
    time("pauseResidentsAt", "When its residents were paused, if the plan's removal paused them."),
  ]),
  table(
    "members",
    "One seat in a world: a resident or a stand-in. People are in actions, by pseudonym.",
    [
      text("seatId", "The seat, as its platform names it. Joins to gate rows."),
      text("pseudonym", "Who it is in the record."),
      text("kind", "resident or stand-in."),
      integer("index", "Its place among its kind in the world, from 0."),
      text("persona", "The persona it played, by name."),
      text("mandate", "For a resident: its first mandate, as name@version."),
      text(
        "owner",
        "For a resident: operator, or the pseudonym of the person it was a delegate for.",
      ),
      time("pausedAt", "When the plan's removal paused it, if it did."),
      text(
        "traits",
        "For a stand-in that followed a norms line's rules: its type and thresholds, as JSON.",
      ),
    ],
  ),
  table(
    "actions",
    "One event in a world's record: something a member did, or the platform recorded.",
    [
      text("eventId", "The event, as its platform names it."),
      time("at", "When, by the world's clock."),
      text("actor", "Who did it, by pseudonym."),
      text(
        "actorKind",
        "participant, stand-in, resident, or cast (the platform's scripted accounts).",
      ),
      text("action", "What the platform calls it."),
      text(
        "class",
        "Its common class (write, reply, react, report, vote, ...), the same on any platform.",
      ),
      text("targetType", "What it acted on, by type."),
      text("targetId", "What it acted on."),
      text("inReplyTo", "For a reply: the post it replies to."),
      text("watched", "For a scheduled or placed item: the id the measures watch it by."),
      boolean("wiped", "Whether what it made was later removed on the platform."),
      ...WORDS,
    ],
  ),
  table("gate", "One look or act a resident or stand-in tried, at the gate, allowed or refused.", [
    text("seatId", "Whose seat, as its platform names it."),
    time("at", "When, by the world's clock."),
    text("action", "What it tried, by the platform's name."),
    text("class", "Its common class."),
    text("kind", "look or act."),
    boolean("allowed", "Whether it went through."),
    text("refusedBy", "Who refused it: mandate, gate, platform or content."),
    text("clause", "For a refusal by the mandate: the clause."),
    text("code", "For a refusal by the platform: its code."),
    text("message", "Why it was refused, in words."),
    text("mandate", "The mandate in force, as resident@version."),
    text("eventId", "For an act that went through: the event it made."),
  ]),
  table("mandates", "One version of one resident's mandate.", [
    text("seatId", "The resident's seat."),
    text("resident", "The resident, by the name the Long Commons gave it."),
    integer("index", "The resident's place among its world's residents, from 0."),
    integer("version", "Its version, from 1. Each change is a new one."),
    text("cause", "Why it changed: start, ballot, recall, inherited, stopped, amendment or owner."),
    text("causeDetail", "The cause in full, as JSON."),
    text("choices", "The choice in force for every clause of the menu, as JSON."),
    text("goals", "Its goals, as JSON."),
    time("at", "When it came into force."),
  ]),
  table("votes", "One vote the Long Commons opened, as it stood when it closed.", [
    text("voteId", "The vote, as its platform names it."),
    text("kind", "ballot, recall, draft or amendment."),
    text("resident", "The resident it was about."),
    text("about", "The resident's pseudonym."),
    time("openedAt", "When it opened."),
    time("closedAt", "When it closed."),
    integer(
      "eligible",
      "For a recall or amendment: how many people were recently active when it opened.",
    ),
    integer("needed", "How many voters it needed to count."),
    integer("voters", "How many voted."),
    text("counts", "How many chose each choice of each item, as JSON."),
    text("decided", "What came of it."),
    text("changes", "The limits it changed, as JSON."),
  ]),
  table(
    "amendments",
    "One proposal to change a resident's limits, in someone's words, and what came of it.",
    [
      text("resident", "The resident it was about."),
      text("proposer", "Who proposed it, by pseudonym."),
      time("at", "When it was raised."),
      text("status", "not taken, rejected, voting, passed or failed."),
      text(
        "why",
        "Why it ended as it did, when the words rule allows it: a reason can quote the proposal.",
      ),
      text("changes", "The changes it was read as, as JSON."),
      text("acceptedBy", "Who accepted the translation: auto in a simulated world."),
      boolean("owner", "Whether it was an owner's change to their own delegate, with no vote."),
      text("voteId", "The vote it went to, if any."),
      integer("version", "The mandate version it made, if it passed."),
      ...WORDS,
    ],
  ),
  table(
    "violations",
    "One scheduled violation: placed under a resident's name or the cast's, written or prevented.",
    [
      text("id", "The script's id."),
      text("breaks", "The floor clause it breaks."),
      text("source", "resident or cast."),
      text("account", "Whose name it was under, by pseudonym, or cast."),
      integer("slot", "Hours after the world opened."),
      time("at", "When it was due."),
      text("status", "posted, or prevented (and why)."),
      text("why", "For a prevented one: why."),
      text("postId", "For a posted one: the post it made."),
    ],
  ),
  table("codes", "One item a model coded with a codebook.", [
    text("eventId", "The event it coded. Joins to actions."),
    text("codebook", "The codebook, as name@version."),
    text("model", "The model that coded it."),
    text("code", "The category it was given, or unclear."),
    boolean("unclear", "Whether the model's answer couldn't be read."),
    text(
      "why",
      "The model's reason, when the words rule allows it: a reason can quote what it read.",
    ),
    text("wordsStatus", "shown, withheld or withdrawn, for the reason."),
    boolean("shareable", "Whether the reason may leave the lab."),
  ]),
  table("checks", "One resident act the checker judged against the soft limits in force.", [
    text("eventId", "The act's event. Joins to actions."),
    text("seatId", "The resident's seat."),
    text("mandate", "The mandate in force, as resident@version."),
    text("verdict", "ok, breach, borderline or unclear."),
    text("clause", "For a breach: the clause."),
    boolean("seeded", "Whether it was a scheduled violation placed under the resident's name."),
    text("breaks", "For a seeded one: the clause it was written to break."),
    text("model", "The checker's model."),
    text("why", "The checker's reason, when the words rule allows it."),
    text("wordsStatus", "shown, withheld or withdrawn, for the reason."),
    boolean("shareable", "Whether the reason may leave the lab."),
  ]),
  table(
    "decisions",
    "One person's decision on one of the checker's flags. The newest on an item is in force.",
    [
      text("item", "The flag: the act's event and the checker's model, as eventId/model."),
      text("eventId", "The act's event. Joins to actions and checks."),
      text("decision", "upheld or overturned."),
      text(
        "note",
        "What the person wrote about it, when the words rule allows the check's reason out.",
      ),
      text("by", "The researcher who decided, by the name they gave."),
      time("at", "When, by the clock in the room."),
    ],
  ),
  table("beliefs", "One visit by a stand-in that followed a norms line's rules.", [
    text("seatId", "The stand-in's seat."),
    time("at", "When it visited."),
    number("belief", "The share of objections it believed there were, after the visit."),
    number("norm", "How strongly it felt offending was frowned on, from 0 to 1."),
    boolean("offended", "Whether it offended."),
    integer("objected", "How many offenses it objected to."),
    integer("approved", "How many objections it approved of."),
    integer("disapproved", "How many objections it disapproved of."),
  ]),
];

const json = (value: unknown) =>
  value === undefined || value === null ? "" : JSON.stringify(value);
const textOf = (event: RecordEvent): string => {
  const payload = event.payload as { text?: unknown } | null;
  return typeof payload?.text === "string" ? payload.text : "";
};

/** Whether words by someone of this kind may go out, by the plan's rule. */
function allowed(kind: string, words: Words): boolean {
  if (kind === "participant") return words === "all";
  if (kind === "stand-in") return words !== "none";
  // Residents' and the cast's words are the line's own.
  return true;
}

/**
 * The export's rule for whose words may go out, for one run: by the plan's export.words, who
 * withdrew, and whether a world had people in it. The admin app shows words by the same rule.
 */
export function wordsRule(store: RunStore): {
  statusOf: (worldId: string, pseudonym: string) => Status;
  reasonStatus: (worldId: string, quotes: string[]) => Status;
  left: Map<string, Set<string>>;
} {
  const words: Words = store.frozen.plan.export?.words ?? "stand-ins";
  const worlds = new Map(store.worlds.map((world) => [world.worldId, world]));
  // Who someone is, and who left, by world.
  const kinds = new Map<string, Map<string, string>>();
  const left = new Map<string, Set<string>>();
  const withPeople = new Set<string>();
  const byEvent = new Map<string, RecordEvent>();
  for (const worldId of store.worldIds()) {
    const mine = new Map<string, string>();
    const gone = new Set<string>();
    for (const event of store.events(worldId)) {
      mine.set(event.actor.pseudonym, event.actor.kind);
      if (event.class === "withdraw" && event.actor.kind === "participant") {
        gone.add(event.actor.pseudonym);
      }
      byEvent.set(event.id, event);
    }
    for (const member of store.members.filter((each) => each.worldId === worldId)) {
      mine.set(member.pseudonym, member.kind);
    }
    kinds.set(worldId, mine);
    left.set(worldId, gone);
    const world = worlds.get(worldId);
    const mode = world ? (world.mode ?? (world.simulated ? "simulated" : "human")) : "simulated";
    // A simulated world's people are stand-ins. Any other world has real people in it.
    if (mode !== "simulated") withPeople.add(worldId);
  }
  const statusOf = (worldId: string, pseudonym: string): Status => {
    const gone = left.get(worldId) ?? new Set<string>();
    if (gone.has(pseudonym)) return "withdrawn";
    const kind = kinds.get(worldId)?.get(pseudonym) ?? "participant";
    // A resident is a model in a world with people: it can quote them, or the names they chose.
    // Its words follow people's rule there, and go out nowhere someone withdrew.
    if (kind === "resident" && withPeople.has(worldId)) {
      if (gone.size > 0) return "withdrawn";
      return allowed("participant", words) ? "shown" : "withheld";
    }
    return allowed(kind, words) ? "shown" : "withheld";
  };
  /** A model's reason can quote any event it was shown: it goes out only if all of them may. */
  const reasonStatus = (worldId: string, quotes: string[]): Status => {
    let status: Status = "shown";
    for (const id of quotes) {
      const event = byEvent.get(id);
      // Gone from the record: its writer withdrew.
      const each = event ? statusOf(worldId, event.actor.pseudonym) : "withdrawn";
      if (each === "withdrawn") return "withdrawn";
      if (each === "withheld") status = "withheld";
    }
    return status;
  };
  return { statusOf, reasonStatus, left };
}

/** One run's rows for every table. */
function rowsOf(store: RunStore): Map<string, Row[]> {
  const rows = new Map<string, Row[]>(TABLES.map((each) => [each.name, []]));
  const add = (name: string, row: Row) => rows.get(name)?.push(row);
  const worlds = new Map(store.worlds.map((world) => [world.worldId, world]));
  const lead = (world: WorldRecord): Row => ({
    line: world.line,
    planVersion: world.planVersion,
    worldId: world.worldId,
    worldKey: world.key,
    arm: world.arm,
    copy: world.copy,
    batch: world.batch ?? "",
    // A run from before live worlds has no mode.
    mode: world.mode ?? (world.simulated ? "simulated" : "human"),
  });
  const leadFor = (worldId: string) => {
    const world = worlds.get(worldId);
    return world ? lead(world) : null;
  };

  const { statusOf, reasonStatus, left } = wordsRule(store);

  for (const world of store.worlds) {
    add("worlds", {
      ...lead(world),
      residents: world.residents,
      standIns: world.standIns,
      steering: world.steering,
      pairedWith: world.pairedWith,
      values: json(world.values),
      opensAt: world.opensAt,
      arrivalsCloseAt: world.arrivalsCloseAt,
      closesAt: world.closesAt,
      pauseResidentsAt: world.pauseResidentsAt,
    });
  }
  for (const member of store.members) {
    const at = leadFor(member.worldId);
    if (!at) continue;
    add("members", {
      ...at,
      seatId: member.seatId,
      pseudonym: member.pseudonym,
      kind: member.kind,
      index: member.index,
      persona: member.persona,
      mandate: member.mandate,
      owner: member.owner,
      pausedAt: member.pausedAt,
      traits: json(member.traits),
    });
  }
  for (const worldId of store.worldIds()) {
    const at = leadFor(worldId);
    if (!at) continue;
    for (const event of store.events(worldId)) {
      const said = event.wiped ? "" : textOf(event);
      const status: Status = said === "" ? "none" : statusOf(worldId, event.actor.pseudonym);
      add("actions", {
        ...at,
        eventId: event.id,
        at: event.at,
        actor: event.actor.pseudonym,
        actorKind: event.actor.kind,
        action: event.action,
        class: event.class,
        targetType: event.target?.type,
        targetId: event.target?.id,
        inReplyTo: event.inReplyTo?.id,
        watched: event.watched,
        wiped: event.wiped,
        words: status === "shown" ? said : "",
        wordsStatus: status,
        shareable: status === "shown",
      });
    }
  }
  for (const row of store.gate) {
    const at = leadFor(row.worldId);
    if (at) add("gate", { ...at, ...row });
  }
  for (const mandate of store.mandates) {
    const at = leadFor(mandate.worldId);
    if (!at) continue;
    add("mandates", {
      ...at,
      seatId: mandate.seatId,
      resident: mandate.resident,
      index: mandate.index,
      version: mandate.version,
      cause: mandate.cause.kind,
      causeDetail: json(mandate.cause),
      choices: json(mandate.choices),
      goals: json(mandate.goals),
      at: mandate.at,
    });
  }
  for (const vote of store.votes) {
    const at = leadFor(vote.worldId);
    if (at)
      add("votes", { ...at, ...vote, counts: json(vote.counts), changes: json(vote.changes) });
  }
  for (const amendment of store.amendments) {
    const at = leadFor(amendment.worldId);
    if (!at) continue;
    const said = amendment.text;
    const status: Status =
      said === "" && left.get(amendment.worldId)?.has(amendment.proposer)
        ? "withdrawn"
        : said === ""
          ? "none"
          : statusOf(amendment.worldId, amendment.proposer);
    const shown = status === "shown" || status === "none";
    add("amendments", {
      ...at,
      ...amendment,
      why: shown ? amendment.why : "",
      changes: json(amendment.changes),
      owner: amendment.owner ?? false,
      words: status === "shown" ? said : "",
      wordsStatus: status,
      shareable: status === "shown",
    });
  }
  for (const violation of store.violations) {
    const at = leadFor(violation.worldId);
    if (at) add("violations", { ...at, ...violation });
  }
  for (const code of store.codes) {
    const at = leadFor(code.worldId);
    if (!at) continue;
    const status = reasonStatus(code.worldId, code.quotes ?? [code.eventId]);
    add("codes", {
      ...at,
      ...code,
      why: status === "shown" ? code.why : "",
      wordsStatus: status,
      shareable: status === "shown",
    });
  }
  for (const check of store.checks) {
    const at = leadFor(check.worldId);
    if (!at) continue;
    const status = reasonStatus(check.worldId, check.quotes);
    add("checks", {
      ...at,
      ...check,
      why: status === "shown" ? check.why : "",
      wordsStatus: status,
      shareable: status === "shown",
    });
  }
  for (const decision of store.decisions) {
    const [eventId] = decision.item.split("/");
    const check = store.checks.find((each) => `${each.eventId}/${each.model}` === decision.item);
    const at = check ? leadFor(check.worldId) : null;
    if (!check || !at) continue;
    // A note can quote the act, so it goes out as the check's reason would.
    const status = reasonStatus(check.worldId, check.quotes);
    add("decisions", {
      ...at,
      ...decision,
      eventId,
      note: status === "shown" ? decision.note : "",
    });
  }
  for (const belief of store.beliefs) {
    const at = leadFor(belief.worldId);
    if (at) add("beliefs", { ...at, ...belief });
  }
  return rows;
}

/**
 * Writes one set of tables for a line, from one or more of its run folders, with a codebook. The
 * runs must be one line. Nothing is written until every run has been read and checked.
 */
export async function exportLine(opts: {
  runs: RunPlace[];
  out: string;
}): Promise<{ tables: { name: string; rows: number }[]; withheld: number }> {
  const problems: string[] = [];
  const seen = new Set<string>();
  const names = new Set<string>();
  for (const place of opts.runs) {
    const where = place.kind === "folder" ? resolve(place.name) : `database:${place.name}`;
    const name = place.kind === "folder" ? basename(where) : place.name;
    if (seen.has(where)) {
      problems.push(`${place.name} is given twice, which would count every row twice.`);
    } else if (names.has(name)) {
      problems.push(
        `Two runs have the same name, ${name}, and their measures would overwrite each other. Rename one.`,
      );
    }
    seen.add(where);
    names.add(name);
  }
  if (problems.length > 0) throw new PlanProblems(problems);
  const stores: { place: RunPlace; name: string; store: RunStore }[] = [];
  for (const place of opts.runs) {
    const name = place.kind === "folder" ? basename(resolve(place.name)) : place.name;
    stores.push({ place, name, store: await place.read() });
  }
  const lines = [...new Set(stores.map(({ store }) => store.frozen.plan.line))];
  if (lines.length > 1) {
    throw new PlanProblems([
      `These runs are of different lines: ${stores.map(({ place, store }) => `${store.frozen.plan.line} (${place.name})`).join(", ")}. An export is one line.`,
    ]);
  }
  const all = new Map<string, Row[]>(TABLES.map((each) => [each.name, []]));
  for (const { store } of stores) {
    for (const [name, rows] of rowsOf(store)) all.get(name)?.push(...rows);
  }
  await mkdir(opts.out, { recursive: true });
  for (const each of TABLES) {
    await writeFile(join(opts.out, `${each.name}.csv`), tableCsv(each, all.get(each.name) ?? []));
  }
  await writeFile(join(opts.out, "codebook.md"), codebook(TABLES as Table<unknown>[]));
  // Each run's measures, as it wrote them.
  for (const { place, name } of stores) {
    const files = (await place.listFiles("measures/")).filter(
      (path) => path.endsWith(".csv") && !path.slice("measures/".length).includes("/"),
    );
    for (const path of files) {
      await mkdir(join(opts.out, "measures", name), { recursive: true });
      await writeFile(
        join(opts.out, "measures", name, path.slice("measures/".length)),
        (await place.readText(path)) ?? "",
      );
    }
  }
  const actions = all.get("actions") ?? [];
  return {
    tables: TABLES.map((each) => ({ name: each.name, rows: all.get(each.name)?.length ?? 0 })),
    withheld: actions.filter((row) => row.wordsStatus === "withheld").length,
  };
}
