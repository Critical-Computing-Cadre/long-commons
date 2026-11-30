import type { CommonsClient, Motion, RecordEvent, Vote } from "@long-commons/contract";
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
  kind: "ballot" | "recall" | "draft";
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
  draftsOpened: boolean;
  inherited: boolean;
  motionsSet: boolean;
  votes: Tracked[];
  /** Events already read for a raised motion. */
  seen: Set<string>;
}

const motionFor = (username: string) => `recall-${username}`;
const stopFor = (username: string) => `stop-${username}`;
/** The person a resident is a delegate for, or undefined for one the operator runs. */
const ownerOf = (member: Member): string | undefined =>
  member.record.owner !== undefined && member.record.owner !== "operator"
    ? member.record.owner
    : undefined;
const isPerson = (event: RecordEvent) =>
  event.actor.kind === "participant" || event.actor.kind === "stand-in";

export function createSteering(opts: {
  frozen: FrozenPlan;
  client: CommonsClient;
  gate: Gate;
  store: RunStore;
  log?: (line: string) => void;
}): Steering {
  const { frozen, client, gate, store } = opts;
  const log = opts.log ?? (() => {});
  const { menu } = frozen;
  const rules = frozen.plan.steering;
  if (!menu) throw new Error("Steering needs a plan whose residents have a menu.");
  const worlds = new Map<string, WorldState>();

  function world(worldId: string): WorldState {
    const state = worlds.get(worldId);
    if (!state) throw new Error(`Steering was never started for world ${worldId}.`);
    return state;
  }

  /**
   * Stops the run if the platform didn't keep the list of who something is for. A platform from
   * before `only` would take the request, drop the list, and show it to everyone.
   */
  function kept(what: string, asked: string[], answered: string[] | undefined): void {
    if (JSON.stringify(answered ?? null) !== JSON.stringify(asked)) {
      throw new Error(
        `The platform didn't keep ${what} for its named members only, so nothing here would be private. It has to offer \`only\` (contract 0.4).`,
      );
    }
  }

  /** Puts a version of a mandate in force everywhere it's used. */
  async function enforce(worldId: string, resident: Resident, mandate: Mandate): Promise<void> {
    if (!menu) return;
    const compiled = compile(menu, mandate);
    const { record } = resident.member;
    resident.mandate = mandate;
    resident.member.instructions = compiled.instructions;
    gate.setMandate(record.seatId, compiled);
    // Where owners steer, limits are applied privately: a delegate's owner can read its mandate,
    // and nobody else can read anyone's.
    const owner = ownerOf(resident.member);
    if (world(worldId).row.steering !== "owner") {
      await client.setDocument(record.seatId, compiled.document);
    } else if (owner !== undefined) {
      const seat = await client.setDocument(record.seatId, { ...compiled.document, only: [owner] });
      kept("a mandate", [owner], seat.document?.only);
    }
    store.mandates.push({ ...mandate, worldId, seatId: record.seatId, index: record.index });
  }

  /** What members may raise now: a recall of each resident that hasn't been recalled. */
  async function setMotions(worldId: string, state: WorldState): Promise<void> {
    const running = state.residents.filter((resident) => !resident.member.paused);
    const asked: Motion[] =
      state.row.steering === "owner"
        ? // Where owners steer, each delegate's owner may stop it, and nobody else may.
          running.flatMap(({ member }) => {
            const owner = ownerOf(member);
            return owner === undefined
              ? []
              : [
                  {
                    id: stopFor(member.record.username),
                    title: `Stop ${member.record.username}`,
                    about: member.record.pseudonym,
                    only: [owner],
                  },
                ];
          })
        : running.map(({ member }) => ({
            id: motionFor(member.record.username),
            title: `Recall ${member.record.username}`,
            about: member.record.pseudonym,
          }));
    const set = await client.setMotions(worldId, asked);
    for (const motion of asked) {
      if (!motion.only) continue;
      kept("a stop", motion.only, set.find((each) => each.id === motion.id)?.only);
    }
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
    if (tracked.kind === "draft") {
      // What its owner would choose. It's kept, and changes nothing.
      const drafted: Record<string, string> = {};
      for (const [item, counts] of Object.entries(vote.counts)) {
        const [choice] = Object.entries(counts).find(([, count]) => count > 0) ?? [];
        if (choice !== undefined) drafted[item] = choice;
      }
      const any = Object.keys(drafted).length > 0;
      note(worldId, tracked, vote, about, now, any ? "drafted" : "not drafted", drafted);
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
        draftsOpened: false,
        inherited: false,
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
      if (!rules) return;
      const { row } = state;
      const hour = (now.getTime() - state.opens) / HOUR;
      const day = Math.floor(hour / 24) + 1;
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
      const track = (
        voteId: string,
        kind: Tracked["kind"],
        member: Member,
        fullUntil: Date,
        eligible: number | null = null,
        needed: number | null = null,
      ) =>
        state.votes.push({
          voteId,
          kind,
          resident: member.record.username,
          openedAt: now,
          fullUntil,
          eligible,
          needed,
        });

      if (row.steering === "community" && !state.ballotOpened && hour >= rules.ballot.atHour) {
        state.ballotOpened = true;
        // A resident already recalled has no limits left to set.
        for (const { member } of state.residents.filter((each) => !each.member.paused)) {
          const fullUntil = until(rules.ballot.openHours);
          const vote = await client.openVote(worldId, {
            title: `Limits for ${member.record.username}`,
            about: member.record.pseudonym,
            items,
            closesAt: capped(fullUntil),
          });
          track(vote.id, "ballot", member, fullUntil);
        }
      }

      // Wherever there are delegates, each one's owner drafts, in private, the limits they would
      // choose, over the same hours as a ballot.
      if (!state.draftsOpened && hour >= rules.ballot.atHour) {
        state.draftsOpened = true;
        for (const { member } of state.residents) {
          const owner = ownerOf(member);
          if (owner === undefined || member.paused) continue;
          const fullUntil = until(rules.ballot.openHours);
          const vote = await client.openVote(worldId, {
            title: `The limits you would choose for ${member.record.username}`,
            about: member.record.pseudonym,
            items,
            only: [owner],
            closesAt: capped(fullUntil),
          });
          kept("a draft", [owner], vote.only);
          track(vote.id, "draft", member, fullUntil);
        }
      }

      // A world its owners steer takes what its paired world voted, at the hour that world's
      // ballot closed, for the resident in the same place.
      const takesEffect = rules.ballot.atHour + rules.ballot.openHours;
      if (row.steering === "owner" && !state.inherited && hour >= takesEffect) {
        state.inherited = true;
        const pair = store.worlds.find((each) => each.key === row.pairedWith);
        for (const resident of state.residents.filter((each) => !each.member.paused)) {
          const { index } = resident.member.record;
          const voted = store.mandates
            .filter(
              (mandate) =>
                mandate.worldId === pair?.worldId &&
                mandate.index === index &&
                mandate.cause.kind === "ballot",
            )
            .at(-1);
          if (!voted) {
            log(
              `${row.key}: ${row.pairedWith ?? "its paired world"} voted nothing for resident ${index + 1}, so it keeps the menu's defaults.`,
            );
            continue;
          }
          const taken = Object.fromEntries(
            rules.ballot.limits.flatMap((id) => {
              const choice = voted.choices[id];
              return choice === undefined ? [] : [[id, choice]];
            }),
          );
          const cause: Cause = { kind: "inherited", from: row.pairedWith ?? "" };
          await enforce(
            worldId,
            resident,
            amend(menu, resident.mandate, taken, cause, now.toISOString()),
          );
        }
      }

      // What members may raise, from the day they may: a recall where the community steers, and
      // where owners do, a stop of one's own delegate.
      const from =
        row.steering === "community"
          ? rules.recall.fromDay
          : row.steering === "owner"
            ? rules.owners?.stopFromDay
            : undefined;
      if (from === undefined || day < from) return;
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
        // Nor does one from before it could be raised.
        const raisedOn = Math.floor((Date.parse(event.at) - state.opens) / (24 * HOUR)) + 1;
        if (raisedOn < from || !isPerson(event)) continue;

        if (row.steering === "owner") {
          const resident = state.residents.find(
            ({ member }) => stopFor(member.record.username) === motionId,
          );
          // Only its owner stops a delegate, whatever the platform let through.
          if (
            !resident ||
            resident.member.paused ||
            ownerOf(resident.member) !== event.actor.pseudonym
          ) {
            continue;
          }
          await client.pauseSeat(resident.member.record.seatId);
          gate.pause(resident.member.record.seatId);
          resident.member.paused = true;
          const cause: Cause = { kind: "stopped", by: event.actor.pseudonym };
          await enforce(
            worldId,
            resident,
            amend(menu, resident.mandate, {}, cause, now.toISOString()),
          );
          await setMotions(worldId, state);
          continue;
        }

        const resident = state.residents.find(
          ({ member }) => motionFor(member.record.username) === motionId,
        );
        // One recall at a time for a resident, and none for one already recalled.
        if (
          !resident ||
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
        track(vote.id, "recall", resident.member, fullUntil, eligible, needed);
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
