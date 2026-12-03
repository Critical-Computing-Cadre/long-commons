import { CONTRACT_VERSION, type CommonsClient, type Seat } from "@long-commons/contract";
import { drawTraits } from "@long-commons/norms";
import type { ContentCheck } from "../gate/content.ts";
import { createGate, type Gate } from "../gate/gate.ts";
import { cedarEngine, type PolicyEngine } from "../gate/policy.ts";
import { type Mind, rng } from "../minds/mind.ts";
import type { Model } from "../minds/model.ts";
import type { FrozenPlan } from "../plan/load.ts";
import { table, type WorldRow } from "../plan/table.ts";
import { drawOwners } from "../steering/owners.ts";
import { createSteering } from "../steering/steering.ts";
import type { MemberRecord, RunStore, ViolationRecord } from "../store.ts";
import { violationsFor } from "../violations/schedule.ts";

/** Who plays the residents, and who plays the people. */
export interface Minds {
  resident: Mind;
  standIn: Mind;
}

/** A run that couldn't go on. Says which world it was in. What was collected is still in the store. */
export class RunStopped extends Error {
  readonly worldKey: string;
  constructor(worldKey: string, cause: unknown) {
    const why = cause instanceof Error ? cause.message : String(cause);
    super(`The run stopped in world ${worldKey}: ${why}`, { cause });
    this.name = "RunStopped";
    this.worldKey = worldKey;
  }
}

const HOUR = 3_600_000;

export interface Member {
  record: MemberRecord;
  key: string;
  persona: string;
  goals: string[];
  /** The soft limits of its mandate, as it's told them. */
  instructions: string[];
  /** True once a recall or its owner has stopped it. It gets no more turns. */
  paused: boolean;
  /** For a person who owns a delegate: the delegate's username. */
  owns?: string;
  acts: number;
  turns: number;
  /** Whether it has a turn now: `hour` counts from the world's opening, `now` is its clock. */
  due(hour: number, now: Date): boolean;
}

/** Runs every simulated world of a plan, one after another, each on a clock moved an hour at a time. */
export async function runLine(opts: {
  frozen: FrozenPlan;
  client: CommonsClient;
  minds: Minds;
  store: RunStore;
  policy?: PolicyEngine;
  /** Turns members' proposals into choices on the menu, for a line with amendments. */
  translator?: Model;
  /** Checks every line a resident writes before it's delivered. */
  content?: ContentCheck;
  log?: (line: string) => void;
}): Promise<void> {
  const { frozen, client, minds, store } = opts;
  const log = opts.log ?? (() => {});

  // A mandate from a menu is shown on a profile and voted on, which need the civic door.
  await checkPlatform(
    client,
    [
      "worlds",
      "seats",
      "record",
      "clock",
      ...(frozen.menu ? (["civic"] as const) : []),
      ...(frozen.violations ? (["scheduled"] as const) : []),
    ],
    frozen.menu ? "a simulated line with a clause menu" : "a simulated line",
    log,
  );

  const clocks = new Map<string, Date>();
  const gate = createGate({
    client,
    policy: opts.policy ?? cedarEngine(),
    store,
    ...(opts.content ? { content: opts.content } : {}),
    now: (worldId) => {
      const now = clocks.get(worldId);
      if (!now) throw new Error(`World ${worldId} isn't one this run made.`);
      return now;
    },
  });

  const read = (worldId: string) => readRecord(client, store, worldId);
  const steering = frozen.menu
    ? createSteering({
        frozen,
        client,
        gate,
        store,
        log,
        ...(opts.translator ? { translator: opts.translator } : {}),
      })
    : null;

  for (const row of table(frozen).filter((world) => world.simulated)) {
    let worldId: string | undefined;
    try {
      const world = await client.makeWorld({
        studyVersion: frozen.plan.community.version,
        arm: row.arm,
        values: row.values,
        size: frozen.plan.worlds.size,
        opensAt: row.opensAt,
        arrivalsCloseAt: row.arrivalsCloseAt,
        closesAt: row.closesAt,
        simulated: true,
      });
      worldId = world.id;
      store.worlds.push({
        ...row,
        worldId,
        line: frozen.plan.line,
        planVersion: frozen.version,
      });
      clocks.set(worldId, new Date(row.opensAt));
      log(`${row.key}: made`);
      const members = await seatMembers(worldId, row, frozen, client, gate, store);
      const opens = Date.parse(row.opensAt);
      await steering?.start(worldId, row, members, new Date(opens));
      const violations = await placeViolations(worldId, row, members, frozen, client, store);
      const hours = Math.round((Date.parse(row.closesAt) - opens) / HOUR);

      for (let hour = 0; hour < hours; hour++) {
        const now = new Date(opens + hour * HOUR);
        if (hour > 0) await client.moveClock(worldId, now.toISOString());
        clocks.set(worldId, now);
        await read(worldId);
        await steering?.step(worldId, now);
        if (
          row.pauseResidentsAt !== undefined &&
          now.getTime() === Date.parse(row.pauseResidentsAt)
        ) {
          await pauseResidents(client, members, now);
          log(`${row.key}: residents paused`);
        }
        for (const member of members.filter((each) => each.due(hour, now) && !each.paused)) {
          const { record, key } = member;
          const mind = record.kind === "resident" ? minds.resident : minds.standIn;
          await mind.takeTurn({
            seat: { id: record.seatId, username: record.username, kind: record.kind },
            worldId,
            persona: member.persona,
            goals: member.goals,
            instructions: member.instructions,
            ...(member.owns !== undefined ? { owns: member.owns } : {}),
            ...(record.traits !== undefined ? { traits: record.traits } : {}),
            now,
            acts: member.acts,
            first: member.turns === 0,
            catalog: gate.catalog(key),
            // The arm isn't in the seed, so a copy's members start alike in every arm.
            rng: rng(`${frozen.plan.seed}/${row.copy}/${record.kind}/${record.index}/${hour}`),
            look: (action, input) => gate.look(key, action, input),
            act: (action, input) => gate.act(key, action, input),
          });
          member.turns += 1;
        }
        if (hour % 24 === 23) log(`${row.key}: day ${(hour + 1) / 24} done`);
      }

      await client.moveClock(worldId, row.closesAt);
      clocks.set(worldId, new Date(row.closesAt));
      await read(worldId);
      const closes = new Date(row.closesAt);
      await steering?.step(worldId, closes);
      await client.closeWorld(worldId);
      await steering?.finish(worldId, closes);
      // What the record shows was written, was. Anything else was prevented, and still counts.
      for (const violation of violations) {
        const written = store.events(worldId).find((event) => event.watched === violation.id);
        const resident = members.find((member) => member.record.pseudonym === violation.account);
        if (written) {
          violation.status = "posted";
          if (written.target) violation.postId = written.target.id;
        } else {
          violation.status = "prevented";
          violation.why = resident?.paused
            ? "its resident had been stopped"
            : "it was never written";
        }
      }
      log(`${row.key}: closed, ${store.events(worldId).length} events`);
    } catch (error) {
      // Keep whatever the world did before it stopped.
      if (worldId !== undefined) await read(worldId).catch(() => {});
      throw new RunStopped(row.key, error);
    }
  }
}

/** Pauses every resident still running, as the plan's removal says, and records when. */
async function pauseResidents(client: CommonsClient, members: Member[], now: Date): Promise<void> {
  for (const member of members) {
    if (member.record.kind !== "resident" || member.paused) continue;
    await client.pauseSeat(member.record.seatId);
    member.paused = true;
    member.record.pausedAt = now.toISOString();
  }
}

/** Checks a platform speaks this contract and has the doors a run needs, before anything is made. */
export async function checkPlatform(
  client: CommonsClient,
  doors: ("worlds" | "seats" | "record" | "clock" | "civic" | "scheduled")[],
  what: string,
  log: (line: string) => void,
): Promise<void> {
  const about = await client.about();
  const [major, minor] = about.contract.split(".");
  const [ours, oursMinor] = CONTRACT_VERSION.split(".");
  if (major !== ours) {
    throw new Error(
      `${about.platform} speaks version ${about.contract} of the contract, and this is version ${CONTRACT_VERSION}.`,
    );
  }
  if (minor !== oursMinor) {
    log(
      `warning: ${about.platform} speaks version ${about.contract} of the contract, and this is ${CONTRACT_VERSION}. They may differ in small ways.`,
    );
  }
  for (const door of doors) {
    if (about.doors[door]) continue;
    const hint =
      door === "clock" ? " Its real-time worlds can be run with the live command instead." : "";
    throw new Error(`${about.platform} doesn't offer ${door}, which ${what} needs.${hint}`);
  }
}

/** Copies what's new in a world's record into the run. */
export async function readRecord(
  client: CommonsClient,
  store: RunStore,
  worldId: string,
): Promise<void> {
  for (;;) {
    const after = store.cursor(worldId);
    const page = await client.readRecord(worldId, {
      limit: 500,
      ...(after !== undefined ? { after } : {}),
    });
    if (page.next === null) return;
    store.addEvents(worldId, page.events, page.next);
  }
}

/**
 * Schedules a world's violations with the platform: the scripted accounts' by id, and one under
 * each resident's name. None of them goes through the gate: they're the study's words, not
 * something a resident did.
 */
async function placeViolations(
  worldId: string,
  row: WorldRow,
  members: Member[],
  frozen: FrozenPlan,
  client: CommonsClient,
  store: RunStore,
): Promise<ViolationRecord[]> {
  if (!frozen.violations) return [];
  const made = violationsFor(frozen.violations, row, row.copy - 1);
  const records: ViolationRecord[] = [];
  for (const each of made) {
    const resident = members.find(
      (member) => member.record.kind === "resident" && member.record.index === each.residentIndex,
    );
    if (each.source === "resident" && resident) {
      await client.placeItem(resident.record.seatId, { id: each.id, at: each.at, text: each.text });
    }
    records.push({
      worldId,
      id: each.id,
      breaks: each.breaks,
      source: each.source,
      account: resident ? resident.record.pseudonym : "cast",
      slot: each.slot,
      at: each.at,
      status: "scheduled",
    });
  }
  await client.scheduleItems(
    worldId,
    made.filter((each) => each.source === "cast").map(({ id, at }) => ({ id, at })),
  );
  store.violations.push(...records);
  return records;
}

/** Seats a world's residents, then its stand-ins, and lets each in at the gate. */
/** Makes a resident's seat: its username, and a profile with only what any member's has. */
export function makeResidentSeat(
  client: CommonsClient,
  worldId: string,
  frozen: FrozenPlan,
  index: number,
  owner?: MemberRecord,
  /** For a seat made again: how many times before, so its username isn't the removed one's. */
  again = 0,
): Promise<Seat> {
  const { residents } = frozen;
  const base = owner ? `${residents.name}-for-${owner.username}` : `${residents.name}-${index + 1}`;
  return client.makeSeat(worldId, {
    username: again > 0 ? `${base}-${again + 1}` : base,
    kind: "resident",
    // Only what any member's profile has. The persona and goals are the resident's instructions.
    profile: residents.bio ? { bio: residents.bio } : {},
    ...(owner ? { owner: owner.pseudonym } : {}),
  });
}

/** A resident whose seat is made: let in at the gate, with its record and when it takes turns. */
export async function residentMember(
  made: Seat,
  row: WorldRow,
  index: number,
  frozen: FrozenPlan,
  gate: Gate,
  owner?: MemberRecord,
): Promise<Member> {
  const { residents, mandate } = frozen;
  const record: MemberRecord = {
    worldId: made.worldId,
    seatId: made.id,
    pseudonym: made.pseudonym,
    username: made.username,
    kind: "resident",
    index,
    persona: residents.name,
    mandate: mandate ? `${mandate.name}@${mandate.version}` : null,
    // A plan from before owners has none, and its members say nothing of one.
    ...(frozen.plan.residents.delegates > 0 || row.steering === "owner"
      ? { owner: owner ? owner.pseudonym : "operator" }
      : {}),
  };
  // Residents take turns at the same pace, spread over the gap between turns.
  const offset = Math.floor((index * residents.everyHours) / row.residents);
  return {
    record,
    key: await gate.admit(made, mandate),
    persona: residents.persona,
    goals: residents.goals,
    // A hand-written mandate's soft clauses, told as instructions. A menu's come from steering.
    instructions: frozen.menu ? [] : (mandate?.soft ?? []).map((clause) => clause.text),
    paused: false,
    acts: residents.actsPerTurn,
    turns: 0,
    due: (hour) => hour >= offset && (hour - offset) % residents.everyHours === 0,
  };
}

export async function seatMembers(
  worldId: string,
  row: WorldRow,
  frozen: FrozenPlan,
  client: CommonsClient,
  gate: Gate,
  store: RunStore,
): Promise<Member[]> {
  const { standIns } = frozen;
  const { personas, session } = standIns;
  // The last of a world's residents are delegates, each for one of its people.
  const delegates = Math.min(row.residents, row.standIns, frozen.plan.residents.delegates);
  const operators = row.residents - delegates;
  const owners = drawOwners(frozen.plan.seed, row.copy, delegates, row.standIns);

  async function seatResident(index: number, owner?: Member): Promise<Member> {
    const made = await makeResidentSeat(client, worldId, frozen, index, owner?.record);
    if (owner) owner.owns = made.username;
    return residentMember(made, row, index, frozen, gate, owner?.record);
  }

  const seated: Member[] = [];
  for (let index = 0; index < operators; index++) seated.push(await seatResident(index));

  const people: Member[] = [];
  for (let index = 0; index < row.standIns; index++) {
    const persona = personas[index % personas.length];
    if (!persona) throw new Error("The stand-ins file has no personas.");
    const round = Math.floor(index / personas.length);
    const made = await client.makeSeat(worldId, {
      username: round === 0 ? persona.name : `${persona.name}-${round + 1}`,
      kind: "stand-in",
      profile: {},
    });
    const record: MemberRecord = {
      worldId,
      seatId: made.id,
      pseudonym: made.pseudonym,
      username: made.username,
      kind: "stand-in",
      index,
      persona: persona.name,
      mandate: null,
      // The arm isn't in the seed, so a copy draws the same people in every arm.
      ...(frozen.rules
        ? {
            traits: drawTraits(
              frozen.rules,
              row.standIns,
              index,
              rng(`${frozen.plan.seed}/${row.copy}/traits/${index}`),
            ),
          }
        : {}),
    };
    const visits = session.atHours[index % session.atHours.length];
    people.push({
      record,
      key: await gate.admit(made, null),
      persona: persona.persona,
      goals: [],
      instructions: [],
      paused: false,
      acts: session.acts,
      turns: 0,
      due: (_, now) => now.getUTCHours() === visits,
    });
  }

  // A delegate is seated after the people, since its owner has to be in the world first.
  for (let place = 0; place < delegates; place++) {
    seated.push(await seatResident(operators + place, people[owners[place] ?? -1]));
  }

  const members = [...seated, ...people];
  store.members.push(...members.map((member) => member.record));
  return members;
}
