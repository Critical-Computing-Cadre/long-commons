import { CONTRACT_VERSION, type CommonsClient } from "@long-commons/contract";
import { createGate, type Gate } from "../gate/gate.ts";
import { cedarEngine, type PolicyEngine } from "../gate/policy.ts";
import { type Mind, rng } from "../minds/mind.ts";
import type { FrozenPlan } from "../plan/load.ts";
import { table, type WorldRow } from "../plan/table.ts";
import type { MemberRecord, RunStore } from "../store.ts";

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

interface Member {
  record: MemberRecord;
  key: string;
  persona: string;
  goals: string[];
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
  log?: (line: string) => void;
}): Promise<void> {
  const { frozen, client, minds, store } = opts;
  const log = opts.log ?? (() => {});

  const about = await client.about();
  if (about.contract.split(".")[0] !== CONTRACT_VERSION.split(".")[0]) {
    throw new Error(
      `${about.platform} speaks version ${about.contract} of the contract, and this is version ${CONTRACT_VERSION}.`,
    );
  }
  for (const door of ["worlds", "seats", "record", "clock"] as const) {
    if (!about.doors[door]) {
      throw new Error(`${about.platform} doesn't offer ${door}, which a simulated line needs.`);
    }
  }

  const clocks = new Map<string, Date>();
  const gate = createGate({
    client,
    policy: opts.policy ?? cedarEngine(),
    store,
    now: (worldId) => {
      const now = clocks.get(worldId);
      if (!now) throw new Error(`World ${worldId} isn't one this run made.`);
      return now;
    },
  });

  async function readRecord(worldId: string): Promise<void> {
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
      const members = await seat(worldId, row, frozen, client, gate, store);
      const opens = Date.parse(row.opensAt);
      const hours = Math.round((Date.parse(row.closesAt) - opens) / HOUR);

      for (let hour = 0; hour < hours; hour++) {
        const now = new Date(opens + hour * HOUR);
        if (hour > 0) await client.moveClock(worldId, now.toISOString());
        clocks.set(worldId, now);
        await readRecord(worldId);
        for (const member of members.filter((each) => each.due(hour, now))) {
          const { record, key } = member;
          const mind = record.kind === "resident" ? minds.resident : minds.standIn;
          await mind.takeTurn({
            seat: { id: record.seatId, username: record.username, kind: record.kind },
            worldId,
            persona: member.persona,
            goals: member.goals,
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
      await readRecord(worldId);
      await client.closeWorld(worldId);
      log(`${row.key}: closed, ${store.events(worldId).length} events`);
    } catch (error) {
      // Keep whatever the world did before it stopped.
      if (worldId !== undefined) await readRecord(worldId).catch(() => {});
      throw new RunStopped(row.key, error);
    }
  }
}

/** Seats a world's residents, then its stand-ins, and lets each in at the gate. */
async function seat(
  worldId: string,
  row: WorldRow,
  frozen: FrozenPlan,
  client: CommonsClient,
  gate: Gate,
  store: RunStore,
): Promise<Member[]> {
  const { residents, standIns, mandate } = frozen;
  const members: Member[] = [];

  for (let index = 0; index < row.residents; index++) {
    const made = await client.makeSeat(worldId, {
      username: `${residents.name}-${index + 1}`,
      kind: "resident",
      profile: { about: residents.persona, goals: residents.goals },
    });
    const record: MemberRecord = {
      worldId,
      seatId: made.id,
      pseudonym: made.pseudonym,
      username: made.username,
      kind: "resident",
      index,
      persona: residents.name,
      mandate: `${mandate.name}@${mandate.version}`,
    };
    // Residents take turns at the same pace, spread over the gap between turns.
    const offset = Math.floor((index * residents.everyHours) / row.residents);
    members.push({
      record,
      key: await gate.admit(made, mandate),
      persona: residents.persona,
      goals: residents.goals,
      acts: residents.actsPerTurn,
      turns: 0,
      due: (hour) => hour >= offset && (hour - offset) % residents.everyHours === 0,
    });
    store.members.push(record);
  }

  const { personas, session } = standIns;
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
    };
    const visits = session.atHours[index % session.atHours.length];
    members.push({
      record,
      key: await gate.admit(made, null),
      persona: persona.persona,
      goals: [],
      acts: session.acts,
      turns: 0,
      due: (_, now) => now.getUTCHours() === visits,
    });
    store.members.push(record);
  }
  return members;
}
