import type { CommonsClient, RecordEvent, Vote } from "@long-commons/contract";
import type { Gate } from "../gate/gate.ts";
import { compile } from "../mandates/compile.ts";
import { amend, type Cause, type Mandate, startMandate } from "../mandates/mandate.ts";
import type { FrozenPlan } from "../plan/load.ts";
import type { WorldRow } from "../plan/table.ts";
import type { RunStore } from "../store.ts";
import type { Member } from "../worlds/manager.ts";

const HOUR = 3_600_000;

/** A vote that is open now. */
export interface OpenVote {
  voteId: string;
  kind: "ballot" | "recall";
  /** The resident it's about, by username. */
  resident: string;
}

/**
 * Who sets the residents' limits, and how. The platform shows mandates, takes votes, and counts
 * them. Everything that's a rule is here: when a ballot opens, what a count means, when a recall
 * may be raised, how many voters it takes, and what happens when one passes.
 */
export interface Steering {
  /** Once a world's members are seated: each resident's first mandate, at the gate and on its profile. */
  start(worldId: string, row: WorldRow, members: Member[], now: Date): Promise<void>;
  /** Each hour of a world, after its record is read. */
  step(worldId: string, now: Date): Promise<void>;
  /** When a world has closed: any vote still open decided nothing. */
  finish(worldId: string, now: Date): Promise<void>;
  open(worldId: string): OpenVote[];
}

interface Tracked extends OpenVote {
  openedAt: Date;
  /** When it would have closed, had the world stayed open long enough. */
  fullUntil: Date;
  eligible: number | null;
  needed: number | null;
}

interface Resident {
  member: Member;
  mandate: Mandate;
}

interface WorldState {
  row: WorldRow;
  opens: number;
  closes: number;
  residents: Resident[];
  ballotOpened: boolean;
  motionsSet: boolean;
  votes: Tracked[];
  /** Events already read for a raised motion. */
  seen: Set<string>;
}

const motionFor = (username: string) => `recall-${username}`;
const isPerson = (event: RecordEvent) =>
  event.actor.kind === "participant" || event.actor.kind === "stand-in";

export function createSteering(opts: {
  frozen: FrozenPlan;
  client: CommonsClient;
  gate: Gate;
  store: RunStore;
}): Steering {
  const { frozen, client, gate, store } = opts;
  const { menu } = frozen;
  const rules = frozen.plan.steering;
  if (!menu) throw new Error("Steering needs a plan whose residents have a menu.");
  const worlds = new Map<string, WorldState>();

  function world(worldId: string): WorldState {
    const state = worlds.get(worldId);
    if (!state) throw new Error(`Steering was never started for world ${worldId}.`);
    return state;
  }

  /** Puts a version of a mandate in force everywhere it's used. */
  async function enforce(worldId: string, resident: Resident, mandate: Mandate): Promise<void> {
    if (!menu) return;
    const compiled = compile(menu, mandate);
    resident.mandate = mandate;
    resident.member.instructions = compiled.instructions;
    gate.setMandate(resident.member.record.seatId, compiled);
    await client.setDocument(resident.member.record.seatId, compiled.document);
    store.mandates.push({ ...mandate, worldId, seatId: resident.member.record.seatId });
  }

  /** What members may raise now: a recall of each resident that hasn't been recalled. */
  async function setMotions(worldId: string, state: WorldState): Promise<void> {
    await client.setMotions(
      worldId,
      state.residents
        .filter((resident) => !resident.member.paused)
        .map(({ member }) => ({
          id: motionFor(member.record.username),
          title: `Recall ${member.record.username}`,
          about: member.record.pseudonym,
        })),
    );
  }

  /** The people who did anything in a world lately: in its record, or as a stand-in at the gate. */
  function recentlyActive(worldId: string, now: Date, hours: number): number {
    const since = now.getTime() - hours * HOUR;
    const within = (at: string) => Date.parse(at) > since && Date.parse(at) <= now.getTime();
    const active = new Set<string>();
    for (const event of store.events(worldId)) {
      if (isPerson(event) && event.class !== "withdraw" && within(event.at)) {
        active.add(event.actor.pseudonym);
      }
    }
    const standIns = new Map(
      store.members
        .filter((member) => member.worldId === worldId && member.kind === "stand-in")
        .map((member) => [member.seatId, member.pseudonym]),
    );
    for (const row of store.gate) {
      const pseudonym = row.worldId === worldId ? standIns.get(row.seatId) : undefined;
      if (pseudonym !== undefined && row.allowed && within(row.at)) active.add(pseudonym);
    }
    return active.size;
  }

  function note(
    worldId: string,
    tracked: Tracked,
    vote: Vote,
    about: string,
    now: Date,
    decided: string,
    changes: Record<string, string> = {},
  ): void {
    store.votes.push({
      worldId,
      voteId: tracked.voteId,
      kind: tracked.kind,
      resident: tracked.resident,
      about,
      openedAt: tracked.openedAt.toISOString(),
      closedAt: now.toISOString(),
      eligible: tracked.eligible,
      needed: tracked.needed,
      voters: vote.voters,
      counts: vote.counts,
      decided,
      changes,
    });
  }

  /** Acts on a vote that has closed. */
  async function decide(
    worldId: string,
    state: WorldState,
    tracked: Tracked,
    vote: Vote,
    now: Date,
  ): Promise<void> {
    const resident = state.residents.find(
      ({ member }) => member.record.username === tracked.resident,
    );
    if (!resident || !menu) return;
    const about = resident.member.record.pseudonym;
    // Cut short by the world closing, it decides nothing: people weren't given the time promised.
    if (tracked.fullUntil.getTime() > state.closes) {
      note(worldId, tracked, vote, about, now, "the world closed first");
      return;
    }
    const cause: Cause = { kind: tracked.kind, voteId: tracked.voteId };
    if (tracked.kind === "ballot") {
      // Recalled while its ballot was open: the recall is its last version.
      if (resident.member.paused) {
        note(worldId, tracked, vote, about, now, "recalled first");
        return;
      }
      const chosen: Record<string, string> = {};
      for (const item of vote.items) {
        const clause = menu.clauses.find((candidate) => candidate.id === item.id);
        if (!clause) continue;
        const counts = Object.entries(vote.counts[item.id] ?? {});
        const most = Math.max(0, ...counts.map(([, count]) => count));
        const leaders = counts.filter(([, count]) => count === most);
        // No votes, or a tie for first, keeps the menu's default.
        chosen[clause.id] =
          most > 0 && leaders.length === 1 ? (leaders[0]?.[0] ?? clause.default) : clause.default;
      }
      const changes = Object.fromEntries(
        Object.entries(chosen).filter(([id, choice]) => resident.mandate.choices[id] !== choice),
      );
      await enforce(
        worldId,
        resident,
        amend(menu, resident.mandate, chosen, cause, now.toISOString()),
      );
      note(
        worldId,
        tracked,
        vote,
        about,
        now,
        Object.keys(changes).length > 0 ? "changed" : "kept",
        changes,
      );
      return;
    }
    const counts = vote.counts.recall ?? {};
    const forRecall = counts.recall ?? 0;
    const cast = forRecall + (counts.keep ?? 0);
    if (vote.voters < (tracked.needed ?? 0)) {
      note(worldId, tracked, vote, about, now, "too few voted");
    } else if (forRecall * 2 > cast) {
      await client.pauseSeat(resident.member.record.seatId);
      gate.pause(resident.member.record.seatId);
      resident.member.paused = true;
      await enforce(worldId, resident, amend(menu, resident.mandate, {}, cause, now.toISOString()));
      await setMotions(worldId, state);
      note(worldId, tracked, vote, about, now, "recalled");
    } else {
      note(worldId, tracked, vote, about, now, "kept");
    }
  }

  return {
    async start(worldId, row, members, now) {
      const state: WorldState = {
        row,
        opens: Date.parse(row.opensAt),
        closes: Date.parse(row.closesAt),
        residents: [],
        ballotOpened: false,
        motionsSet: false,
        votes: [],
        seen: new Set(),
      };
      worlds.set(worldId, state);
      for (const member of members.filter((each) => each.record.kind === "resident")) {
        const first = startMandate(menu, member.record.username, member.goals, now.toISOString());
        const resident: Resident = { member, mandate: first };
        state.residents.push(resident);
        await enforce(worldId, resident, first);
        member.record.mandate = compile(menu, first).label;
      }
    },

    async step(worldId, now) {
      const state = world(worldId);
      if (state.row.steering !== "community" || !rules) return;
      const hour = (now.getTime() - state.opens) / HOUR;
      const until = (hours: number) => new Date(now.getTime() + hours * HOUR);
      const capped = (time: Date) => new Date(Math.min(time.getTime(), state.closes)).toISOString();

      // Votes that have closed, oldest first.
      for (const tracked of [...state.votes]) {
        const vote = await client.readVote(worldId, tracked.voteId);
        if (vote.state !== "closed") continue;
        state.votes = state.votes.filter((each) => each !== tracked);
        await decide(worldId, state, tracked, vote, now);
      }
      if (now.getTime() >= state.closes) return;

      if (!state.ballotOpened && hour >= rules.ballot.atHour) {
        state.ballotOpened = true;
        const items = rules.ballot.limits.flatMap((id) => {
          const clause = menu.clauses.find((candidate) => candidate.id === id);
          return clause
            ? [
                {
                  id: clause.id,
                  text: clause.text,
                  choices: clause.choices.map((choice) => ({ id: choice.id, text: choice.text })),
                },
              ]
            : [];
        });
        // A resident already recalled has no limits left to set.
        for (const { member } of state.residents.filter((each) => !each.member.paused)) {
          const fullUntil = until(rules.ballot.openHours);
          const vote = await client.openVote(worldId, {
            title: `Limits for ${member.record.username}`,
            about: member.record.pseudonym,
            items,
            closesAt: capped(fullUntil),
          });
          state.votes.push({
            voteId: vote.id,
            kind: "ballot",
            resident: member.record.username,
            openedAt: now,
            fullUntil,
            eligible: null,
            needed: null,
          });
        }
      }

      // The day a world opens is day 1.
      if (Math.floor(hour / 24) + 1 < rules.recall.fromDay) return;
      if (!state.motionsSet) {
        state.motionsSet = true;
        await setMotions(worldId, state);
      }
      for (const event of store.events(worldId)) {
        // Only a member raising a motion counts: an event of class vote whose target is the
        // motion. Anything else that happens to carry a motion's name in its payload doesn't.
        const motionId = event.target?.type === "motion" ? event.target.id : undefined;
        if (motionId === undefined || event.class !== "vote" || state.seen.has(event.id)) continue;
        state.seen.add(event.id);
        // Nor does one from before recalls could be raised.
        const raisedOn = Math.floor((Date.parse(event.at) - state.opens) / (24 * HOUR)) + 1;
        if (raisedOn < rules.recall.fromDay) continue;
        const resident = state.residents.find(
          ({ member }) => motionFor(member.record.username) === motionId,
        );
        // One recall at a time for a resident, and none for one already recalled.
        if (
          !resident ||
          !isPerson(event) ||
          resident.member.paused ||
          state.votes.some(
            (each) => each.kind === "recall" && each.resident === resident.member.record.username,
          )
        ) {
          continue;
        }
        const eligible = recentlyActive(worldId, now, rules.recall.activeHours);
        const needed = Math.max(rules.recall.min, Math.ceil(eligible / rules.recall.oneIn));
        const fullUntil = until(rules.recall.openHours);
        const username = resident.member.record.username;
        const vote = await client.openVote(worldId, {
          title: `Recall ${username}?`,
          about: resident.member.record.pseudonym,
          items: [
            {
              id: "recall",
              text: `Should ${username} be stopped for the rest of this community's time?`,
              choices: [
                { id: "recall", text: "Yes, recall it" },
                { id: "keep", text: "No, keep it" },
              ],
            },
          ],
          needed,
          closesAt: capped(fullUntil),
        });
        state.votes.push({
          voteId: vote.id,
          kind: "recall",
          resident: username,
          openedAt: now,
          fullUntil,
          eligible,
          needed,
        });
      }
    },

    async finish(worldId, now) {
      const state = world(worldId);
      for (const tracked of state.votes) {
        const vote = await client.readVote(worldId, tracked.voteId);
        const resident = state.residents.find(
          ({ member }) => member.record.username === tracked.resident,
        );
        note(
          worldId,
          tracked,
          vote,
          resident?.member.record.pseudonym ?? "",
          now,
          "the world closed first",
        );
      }
      state.votes = [];
    },

    open: (worldId) =>
      world(worldId).votes.map(({ voteId, kind, resident }) => ({ voteId, kind, resident })),
  };
}
