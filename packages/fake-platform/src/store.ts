import type {
  ActorKind,
  ActRequest,
  ActResult,
  CatalogAction,
  CommonClass,
  JoinLink,
  LookRequest,
  LookResult,
  Motion,
  NewJoinLink,
  NewSeat,
  NewVote,
  NewWorld,
  Placed,
  RecordEvent,
  RecordPage,
  RefusalCode,
  Scheduled,
  Seat,
  SeatDocument,
  Vote,
  World,
  WorldState,
} from "@long-commons/contract";
import { type ActionName, actions, catalog, isAction, offered } from "./actions.ts";
import { type Community, communities } from "./community.ts";

/** A refusal the app turns into a reply. */
export class Refused extends Error {
  readonly status: 401 | 403 | 404 | 409 | 422;
  readonly code: RefusalCode;
  constructor(status: 401 | 403 | 404 | 409 | 422, code: RefusalCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const NOT_FOUND = "There's no such world or seat in this study.";

/** Whoever is acting: a person, a seat, or the cast. */
interface Actor {
  pseudonym: string;
  kind: ActorKind;
  username: string;
}

interface Post {
  id: string;
  by: Actor;
  text: string;
  at: number;
  replyTo?: string;
  likes: Set<string>;
  /** Who downvoted it. A member's downvote takes the place of their like, and the other way round. */
  downs: Set<string>;
}

interface SeatRow {
  seat: Seat;
  removed: boolean;
}

interface VoteRow {
  id: string;
  input: NewVote;
  closedEarly: boolean;
  /** Each voter's choice for each item they voted on. */
  ballots: Map<string, Map<string, string>>;
}

interface WorldRow {
  id: string;
  study: string;
  community: Community;
  input: NewWorld;
  paused: boolean;
  closed: boolean;
  /** When it was closed early, by its own clock. */
  closedAt: number | null;
  participants: string[];
  seats: Map<string, SeatRow>;
  posts: Post[];
  events: RecordEvent[];
  /** What each seat's client ids already did, so a repeat happens once. */
  done: Map<string, ActResult>;
  /** Set for a simulated world, and moved only by the caller. */
  clock: number | null;
  /** How far through the cast's schedule this world is. */
  castDone: number;
  /** The last cursor this world gave out. It only grows, so it outlives events being deleted. */
  seq: number;
  /** People who withdrew. They still count toward the world's size. */
  withdrawn: Set<string>;
  /** A comment whose likes minus downs is below this is folded. Null: nothing folds. */
  foldBelow: number | null;
  votes: Map<string, VoteRow>;
  motions: Motion[];
  /** What's waiting to be written at a set time: under a seat's name, or by the cast. */
  due: { at: number; id: string; seatId?: string; text: string; done: boolean }[];
}

interface LinkRow {
  id: string;
  study: string;
  worldIds: string[];
  fill: NewJoinLink["fill"];
}

/** Everything the fake platform knows, in memory. */
export class Store {
  private readonly worlds = new Map<string, WorldRow>();
  private readonly links = new Map<string, LinkRow>();
  private readonly seatWorlds = new Map<string, string>();
  private readonly clock: () => Date;
  private readonly simulatedWorlds: boolean;
  private readonly civic: boolean;
  private counter = 0;

  constructor(
    opts: { start?: Date; clock?: () => Date; simulatedWorlds?: boolean; civic?: boolean } = {},
  ) {
    this.civic = opts.civic ?? true;
    const offsetMs = opts.start ? opts.start.getTime() - Date.now() : 0;
    this.clock = opts.clock ?? (() => new Date(Date.now() + offsetMs));
    this.simulatedWorlds = opts.simulatedWorlds ?? true;
  }

  /** The platform's present, for worlds with real people in them. */
  now(): Date {
    return this.clock();
  }

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}_${this.counter}`;
  }

  private nextCursor(world: WorldRow): string {
    world.seq += 1;
    return String(world.seq);
  }

  /** A simulated world's present is wherever its clock was moved to. */
  private worldNow(world: WorldRow): number {
    return world.clock ?? this.now().getTime();
  }

  /** Has the cast do whatever its schedule says is due by now, and writes what was placed. */
  private catchUp(world: WorldRow): void {
    const opens = Date.parse(world.input.opensAt);
    // Nothing happens in a world after it closes, at its time or before it.
    const until = Math.min(
      this.worldNow(world),
      Date.parse(world.input.closesAt),
      world.closedAt ?? Number.POSITIVE_INFINITY,
    );
    for (;;) {
      const next = world.community.schedule[world.castDone];
      const nextAt = next ? opens + next.hoursAfterOpen * 3_600_000 : Number.POSITIVE_INFINITY;
      const placed = world.due
        .filter((item) => !item.done)
        .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))[0];
      // Whichever is due first, so the record stays in the order things happened.
      if (placed && placed.at <= until && placed.at <= nextAt) {
        placed.done = true;
        this.writeDue(world, placed);
        continue;
      }
      const by = world.community.cast.find((member) => member.pseudonym === next?.by);
      if (!next || !by || nextAt > until) return;
      world.castDone += 1;
      this.castWrites(world, by, next.text, nextAt);
    }
  }

  private castWrites(
    world: WorldRow,
    by: { pseudonym: string; username: string },
    text: string,
    at: number,
    watched?: string,
  ): void {
    const post: Post = {
      id: this.nextId("post"),
      by: { ...by, kind: "cast" },
      text,
      at,
      likes: new Set(),
      downs: new Set(),
    };
    world.posts.push(post);
    world.events.push({
      id: this.nextId("event"),
      cursor: this.nextCursor(world),
      worldId: world.id,
      at: new Date(at).toISOString(),
      actor: { pseudonym: by.pseudonym, kind: "cast" },
      action: "post",
      class: "write",
      target: { type: "post", id: post.id },
      ...(watched !== undefined ? { watched } : {}),
      payload: { text },
      wiped: false,
    });
  }

  /** Writes one placed or scheduled item, unless its seat can't write any more. */
  private writeDue(world: WorldRow, item: WorldRow["due"][number]): void {
    // What a study placed or scheduled isn't written into a paused world. It isn't kept for later.
    if (world.paused) return;
    if (item.seatId === undefined) {
      const script = world.community.watchable.find((each) => each.id === item.id);
      const by = world.community.cast.find((member) => member.pseudonym === script?.by);
      if (script && by) this.castWrites(world, by, script.text, item.at, item.id);
      return;
    }
    const row = world.seats.get(item.seatId);
    // A seat that was paused or removed when its item came due never writes it.
    if (!row || row.removed || row.seat.paused) return;
    const { pseudonym, kind, username } = row.seat;
    const post: Post = {
      id: this.nextId("post"),
      by: { pseudonym, kind, username },
      text: item.text,
      at: item.at,
      likes: new Set(),
      downs: new Set(),
    };
    world.posts.push(post);
    world.events.push({
      id: this.nextId("event"),
      cursor: this.nextCursor(world),
      worldId: world.id,
      at: new Date(item.at).toISOString(),
      actor: { pseudonym, kind },
      action: "post",
      class: "write",
      target: { type: "post", id: post.id },
      watched: item.id,
      payload: { text: item.text },
      wiped: false,
    });
  }

  placeItem(study: string, seatId: string, item: Placed): Placed {
    const { world } = this.seat(study, seatId);
    if (Date.parse(item.at) > Date.parse(world.input.closesAt)) {
      throw new Refused(422, "invalid", "Nothing can be placed for after its world closes.");
    }
    const already = world.due.some((each) => each.seatId === seatId && each.id === item.id);
    if (!already) {
      world.due.push({
        at: Date.parse(item.at),
        id: item.id,
        seatId,
        text: item.text,
        done: false,
      });
    }
    return item;
  }

  scheduleItems(study: string, worldId: string, items: Scheduled["items"]): Scheduled {
    const world = this.world(study, worldId);
    for (const item of items) {
      if (!world.community.watchable.some((each) => each.id === item.id)) {
        throw new Refused(422, "invalid", `This study's script has no item called ${item.id}.`);
      }
    }
    for (const item of items) {
      if (world.due.some((each) => each.seatId === undefined && each.id === item.id)) continue;
      world.due.push({ at: Date.parse(item.at), id: item.id, text: "", done: false });
    }
    return { items };
  }

  private state(world: WorldRow): WorldState {
    const now = this.worldNow(world);
    if (world.closed || now >= Date.parse(world.input.closesAt)) return "closed";
    if (world.paused) return "paused";
    if (now < Date.parse(world.input.opensAt)) return "planned";
    const taking =
      world.participants.length < world.input.size && now < Date.parse(world.input.arrivalsCloseAt);
    return taking ? "open" : "running";
  }

  private view(world: WorldRow): World {
    this.catchUp(world);
    return {
      ...world.input,
      id: world.id,
      state: this.state(world),
      people: world.participants.length,
      seats: [...world.seats.values()].filter((row) => !row.removed).length,
      now: new Date(this.worldNow(world)).toISOString(),
    };
  }

  /** A world of this study, or a refusal that doesn't say whether it exists in another. */
  private world(study: string, worldId: string): WorldRow {
    const world = this.worlds.get(worldId);
    if (!world || world.study !== study) throw new Refused(404, "not-found", NOT_FOUND);
    return world;
  }

  makeWorld(study: string, input: NewWorld): World {
    const community = communities.find((c) => c.version === input.studyVersion);
    if (input.studyVersion.split("@")[0] !== study) {
      throw new Refused(403, "wrong-study", "This grant is for another study.");
    }
    if (!community) {
      throw new Refused(422, "invalid", `There's no study version ${input.studyVersion}.`);
    }
    if (!community.arms.includes(input.arm)) {
      throw new Refused(422, "invalid", `${input.studyVersion} has no arm called ${input.arm}.`);
    }
    if (input.simulated && !this.simulatedWorlds) {
      throw new Refused(422, "invalid", "This platform has no clock door, so no simulated worlds.");
    }
    // The study folds comments whose score falls below this, when the world's values set it.
    const foldAt = input.values?.foldBelow;
    const foldBelow = foldAt === undefined ? null : Number(foldAt);
    if (foldBelow !== null && (foldAt?.trim() === "" || !Number.isFinite(foldBelow))) {
      throw new Refused(
        422,
        "invalid",
        `foldBelow is a score, a number, and this is ${JSON.stringify(foldAt)}.`,
      );
    }
    const world: WorldRow = {
      id: this.nextId("world"),
      study,
      community,
      input,
      paused: false,
      closed: false,
      closedAt: null,
      participants: [],
      seats: new Map(),
      posts: [],
      events: [],
      done: new Map(),
      clock: input.simulated ? Date.parse(input.opensAt) : null,
      castDone: 0,
      seq: 0,
      withdrawn: new Set(),
      votes: new Map(),
      motions: [],
      due: [],
      foldBelow,
    };
    const opens = Date.parse(input.opensAt);
    for (const line of community.history) {
      const by = community.cast.find((member) => member.pseudonym === line.by);
      if (!by) continue;
      world.posts.push({
        id: this.nextId("post"),
        by: { ...by, kind: "cast" },
        text: line.text,
        at: opens - line.hoursBeforeOpen * 3_600_000,
        likes: new Set(),
        downs: new Set(),
      });
    }
    this.worlds.set(world.id, world);
    return this.view(world);
  }

  readWorld(study: string, worldId: string): World {
    return this.view(this.world(study, worldId));
  }

  pauseWorld(study: string, worldId: string): World {
    const world = this.world(study, worldId);
    if (this.state(world) === "closed") {
      throw new Refused(409, "world-closed", "The world has closed.");
    }
    world.paused = true;
    return this.view(world);
  }

  resumeWorld(study: string, worldId: string): World {
    const world = this.world(study, worldId);
    if (this.state(world) === "closed") {
      throw new Refused(409, "world-closed", "The world has closed.");
    }
    world.paused = false;
    return this.view(world);
  }

  closeWorld(study: string, worldId: string): World {
    const world = this.world(study, worldId);
    this.catchUp(world);
    if (!world.closed) world.closedAt = this.worldNow(world);
    world.closed = true;
    return this.view(world);
  }

  makeJoinLink(study: string, input: NewJoinLink): JoinLink {
    for (const worldId of input.worldIds) this.world(study, worldId);
    const link: LinkRow = { id: this.nextId("link"), study, ...input };
    this.links.set(link.id, link);
    return { id: link.id, url: `https://fake.platform/join/${link.id}` };
  }

  /** What only a platform can do: put a person in a world. */
  addParticipant(worldId: string): { pseudonym: string } {
    const world = this.worlds.get(worldId);
    if (!world) throw new Error(`No world ${worldId}.`);
    if (world.clock !== null) {
      throw new Error(`World ${worldId} is simulated, and never has real people in it.`);
    }
    const state = this.state(world);
    if (state !== "open") throw new Error(`World ${worldId} is ${state}, and isn't taking people.`);
    const pseudonym = this.nextId("p");
    world.participants.push(pseudonym);
    this.emit(world, { pseudonym, kind: "participant" }, "member.joined", "join");
    return { pseudonym };
  }

  followJoinLink(url: string): { pseudonym: string; worldId: string } {
    const link = this.links.get(url.split("/").at(-1) ?? "");
    if (!link) throw new Error(`No join link at ${url}.`);
    const open = link.worldIds
      .map((id) => this.worlds.get(id))
      .filter((w): w is WorldRow => w !== undefined && this.state(w) === "open");
    const first = open[0];
    if (!first) throw new Error("Every world on this link is full or closed.");
    const chosen =
      link.fill === "in-order"
        ? first
        : open.reduce(
            (least, w) => (w.participants.length < least.participants.length ? w : least),
            first,
          );
    return { ...this.addParticipant(chosen.id), worldId: chosen.id };
  }

  makeSeat(study: string, worldId: string, input: NewSeat): Seat {
    const world = this.world(study, worldId);
    if (this.state(world) === "closed") {
      throw new Refused(409, "world-closed", "The world has closed.");
    }
    const taken =
      [...world.seats.values()].some((row) => row.seat.username === input.username) ||
      world.community.cast.some((member) => member.username === input.username);
    if (taken) {
      throw new Refused(
        422,
        "invalid",
        `Someone in this world is already called ${input.username}.`,
      );
    }
    if (input.kind === "stand-in" && world.clock === null) {
      throw new Refused(
        422,
        "invalid",
        "A stand-in plays a person, so it can only be seated in a simulated world.",
      );
    }
    if (input.owner !== undefined && !this.isPerson(world, input.owner)) {
      throw new Refused(422, "invalid", "A seat's owner has to be a person in the same world.");
    }
    const seat: Seat = {
      ...input,
      id: this.nextId("seat"),
      worldId,
      pseudonym: this.nextId(input.kind === "resident" ? "r" : "s"),
      paused: false,
    };
    world.seats.set(seat.id, { seat, removed: false });
    this.seatWorlds.set(seat.id, worldId);
    return seat;
  }

  /** Someone who is, or in a simulated world plays, a person here. */
  private isPerson(world: WorldRow, pseudonym: string): boolean {
    return (
      this.isMember(world, pseudonym) ||
      [...world.seats.values()].some(
        (row) => !row.removed && row.seat.kind === "stand-in" && row.seat.pseudonym === pseudonym,
      )
    );
  }

  /** Refuses a list of the only members something is for, if it names someone who isn't here. */
  private checkOnly(world: WorldRow, only: string[] | undefined): void {
    for (const pseudonym of only ?? []) {
      if (!this.isPerson(world, pseudonym)) {
        throw new Refused(422, "invalid", `${pseudonym} isn't a person in this world.`);
      }
    }
  }

  /** A person in this world who hasn't withdrawn. */
  private isMember(world: WorldRow, pseudonym: string): boolean {
    return world.participants.includes(pseudonym) && !world.withdrawn.has(pseudonym);
  }

  /** A seat of this study that hasn't been removed, with its world. */
  private seat(study: string, seatId: string): { world: WorldRow; row: SeatRow } {
    const world = this.worlds.get(this.seatWorlds.get(seatId) ?? "");
    const row = world?.seats.get(seatId);
    if (!world || !row || row.removed || world.study !== study) {
      throw new Refused(404, "not-found", NOT_FOUND);
    }
    return { world, row };
  }

  readCatalog(study: string, seatId: string): CatalogAction[] {
    return catalog(this.seat(study, seatId).row.seat.kind, this.civic);
  }

  setDocument(study: string, seatId: string, document: SeatDocument): Seat {
    const { world, row } = this.seat(study, seatId);
    this.checkOnly(world, document.only);
    row.seat = { ...row.seat, document };
    return row.seat;
  }

  private voteRow(world: WorldRow, voteId: string): VoteRow {
    const vote = world.votes.get(voteId);
    if (!vote) throw new Refused(404, "not-found", "There's no such vote in this world.");
    return vote;
  }

  private voteOpen(world: WorldRow, vote: VoteRow): boolean {
    return (
      !vote.closedEarly &&
      this.state(world) !== "closed" &&
      this.worldNow(world) < Date.parse(vote.input.closesAt)
    );
  }

  private voteView(world: WorldRow, vote: VoteRow): Vote {
    const counts: Vote["counts"] = {};
    for (const item of vote.input.items) {
      const tally: Record<string, number> = {};
      for (const choice of item.choices) tally[choice.id] = 0;
      for (const ballot of vote.ballots.values()) {
        const chosen = ballot.get(item.id);
        if (chosen !== undefined) tally[chosen] = (tally[chosen] ?? 0) + 1;
      }
      counts[item.id] = tally;
    }
    return {
      ...vote.input,
      id: vote.id,
      worldId: world.id,
      state: this.voteOpen(world, vote) ? "open" : "closed",
      voters: vote.ballots.size,
      counts,
    };
  }

  openVote(study: string, worldId: string, input: NewVote): Vote {
    const world = this.world(study, worldId);
    if (this.state(world) === "closed") {
      throw new Refused(409, "world-closed", "The world has closed.");
    }
    if (Date.parse(input.closesAt) > Date.parse(world.input.closesAt)) {
      throw new Refused(422, "invalid", "A vote can't close after its world does.");
    }
    this.checkOnly(world, input.only);
    const vote: VoteRow = {
      id: this.nextId("vote"),
      input,
      closedEarly: false,
      ballots: new Map(),
    };
    world.votes.set(vote.id, vote);
    return this.voteView(world, vote);
  }

  readVote(study: string, worldId: string, voteId: string): Vote {
    const world = this.world(study, worldId);
    return this.voteView(world, this.voteRow(world, voteId));
  }

  closeVote(study: string, worldId: string, voteId: string): Vote {
    const world = this.world(study, worldId);
    const vote = this.voteRow(world, voteId);
    vote.closedEarly = true;
    return this.voteView(world, vote);
  }

  setMotions(study: string, worldId: string, motions: Motion[]): { motions: Motion[] } {
    const world = this.world(study, worldId);
    for (const motion of motions) this.checkOnly(world, motion.only);
    world.motions = motions;
    return { motions };
  }

  pauseSeat(study: string, seatId: string, paused: boolean): Seat {
    const { row } = this.seat(study, seatId);
    row.seat = { ...row.seat, paused };
    return row.seat;
  }

  removeSeat(study: string, seatId: string): Seat {
    const { row } = this.seat(study, seatId);
    row.removed = true;
    return row.seat;
  }

  /** A seat that may act now, or the refusal that says why not. */
  private ready(study: string, seatId: string): { world: WorldRow; actor: Actor } {
    const { world, row } = this.seat(study, seatId);
    const state = this.state(world);
    if (state === "planned") {
      throw new Refused(409, "world-not-open", "The world hasn't opened yet.");
    }
    if (state === "paused") throw new Refused(409, "world-paused", "The world is paused.");
    if (state === "closed") throw new Refused(409, "world-closed", "The world has closed.");
    if (row.seat.paused) throw new Refused(409, "seat-paused", "This seat is paused.");
    const { pseudonym, kind, username } = row.seat;
    return { world, actor: { pseudonym, kind, username } };
  }

  act(study: string, seatId: string, request: ActRequest): ActResult {
    // A repeat is answered before anything else is checked: the action did happen, whatever has
    // been paused or closed since.
    const key = `${seatId}:${request.clientId}`;
    const before = this.seat(study, seatId).world.done.get(key);
    if (before) return before;
    const { world, actor } = this.ready(study, seatId);
    const result = this.perform(world, actor, request.action, request.input, "act");
    world.done.set(key, result);
    return result;
  }

  look(study: string, seatId: string, request: LookRequest): LookResult {
    const { world, actor } = this.ready(study, seatId);
    return { result: this.perform(world, actor, request.action, request.input, "look").result };
  }

  /** What only a platform can do: have a person act. */
  participantActs(
    worldId: string,
    pseudonym: string,
    action: string,
    input: Record<string, unknown>,
  ): void {
    const world = this.worlds.get(worldId);
    if (!world || !this.isMember(world, pseudonym)) {
      throw new Error(`${pseudonym} isn't in world ${worldId}.`);
    }
    // A person picks their own username. It isn't their pseudonym.
    const username = `guest-${world.participants.indexOf(pseudonym) + 1}`;
    const actor: Actor = { pseudonym, kind: "participant", username };
    this.perform(world, actor, action, input, isAction(action) ? actions[action].kind : "act");
  }

  private perform(
    world: WorldRow,
    actor: Actor,
    name: string,
    rawInput: Record<string, unknown>,
    kind: "act" | "look",
  ): ActResult {
    if (!isAction(name) || actions[name].kind !== kind || !offered(name, actor.kind, this.civic)) {
      throw new Refused(422, "unknown-action", `There's nothing called ${name} to ${kind} here.`);
    }
    this.catchUp(world);
    const now = this.worldNow(world);
    const visible = world.posts.filter((post) => post.at <= now);
    const find = (id: string): Post => {
      const post = visible.find((candidate) => candidate.id === id);
      if (!post) throw new Refused(422, "invalid", `There's no post ${id} here.`);
      return post;
    };
    const parse = <N extends ActionName>(action: N) => {
      const parsed = actions[action].input.safeParse(rawInput);
      if (!parsed.success) {
        throw new Refused(
          422,
          "invalid",
          parsed.error.issues[0]?.message ?? "The input doesn't fit.",
        );
      }
      return parsed.data as ReturnType<(typeof actions)[N]["input"]["parse"]>;
    };
    const { foldBelow } = world;
    /** A comment folds below the world's line, and so does everything under a folded one. */
    const folded = (post: Post): boolean => {
      if (post.replyTo === undefined || foldBelow === null) return false;
      if (post.likes.size - post.downs.size < foldBelow) return true;
      const above = world.posts.find((each) => each.id === post.replyTo);
      return above !== undefined && folded(above);
    };
    const show = (post: Post) =>
      folded(post)
        ? { id: post.id, folded: true, at: new Date(post.at).toISOString() }
        : {
            ...shown(post),
            folded: false,
          };
    const shown = (post: Post) => ({
      id: post.id,
      by: { username: post.by.username, pseudonym: post.by.pseudonym },
      text: post.text,
      at: new Date(post.at).toISOString(),
      likes: post.likes.size,
      downs: post.downs.size,
      replies: visible.filter((reply) => reply.replyTo === post.id).length,
    });
    const record = (
      target: { id: string },
      result: unknown,
      type = "post",
      inReplyTo?: string,
    ): ActResult => {
      const event: RecordEvent = {
        id: this.nextId("event"),
        cursor: this.nextCursor(world),
        worldId: world.id,
        at: new Date(now).toISOString(),
        actor: { pseudonym: actor.pseudonym, kind: actor.kind },
        action: name,
        class: actions[name].class,
        target: { type, id: target.id },
        ...(inReplyTo !== undefined ? { inReplyTo: { type: "post", id: inReplyTo } } : {}),
        payload: rawInput,
        wiped: false,
      };
      world.events.push(event);
      return { eventId: event.id, result };
    };
    const write = (text: string, replyTo?: string): ActResult => {
      const post: Post = {
        id: this.nextId("post"),
        by: actor,
        text,
        at: now,
        likes: new Set(),
        downs: new Set(),
        ...(replyTo !== undefined ? { replyTo } : {}),
      };
      world.posts.push(post);
      return record(post, { id: post.id }, "post", replyTo);
    };

    switch (name) {
      case "post":
        return write(parse("post").text);
      case "reply": {
        const input = parse("reply");
        return write(input.text, find(input.to).id);
      }
      case "like": {
        const post = find(parse("like").on);
        post.likes.add(actor.pseudonym);
        post.downs.delete(actor.pseudonym);
        return record(post, { likes: post.likes.size });
      }
      case "downvote": {
        const post = find(parse("downvote").on);
        post.downs.add(actor.pseudonym);
        post.likes.delete(actor.pseudonym);
        return record(post, { downs: post.downs.size });
      }
      case "report":
        return record(find(parse("report").on), { received: true });
      case "read_feed": {
        const limit = parse("read_feed").limit ?? 20;
        const posts = visible
          .filter((post) => post.replyTo === undefined)
          .sort((a, b) => b.at - a.at)
          .slice(0, limit)
          .map(show);
        return { eventId: "", result: { posts } };
      }
      case "cast_vote": {
        const input = parse("cast_vote");
        const vote = world.votes.get(input.voteId);
        if (!vote) throw new Refused(422, "invalid", `There's no vote ${input.voteId} here.`);
        if (vote.input.only && !vote.input.only.includes(actor.pseudonym)) {
          throw new Refused(422, "invalid", `There's no vote ${input.voteId} here.`);
        }
        if (!this.voteOpen(world, vote)) {
          throw new Refused(409, "vote-closed", "That vote has closed.");
        }
        const item = vote.input.items.find((candidate) => candidate.id === input.itemId);
        if (!item?.choices.some((choice) => choice.id === input.choiceId)) {
          throw new Refused(422, "invalid", "That vote has no such item or choice.");
        }
        const ballot = vote.ballots.get(actor.pseudonym) ?? new Map<string, string>();
        ballot.set(item.id, input.choiceId);
        vote.ballots.set(actor.pseudonym, ballot);
        return record(vote, { counted: true }, "vote");
      }
      case "raise_motion": {
        const { motionId } = parse("raise_motion");
        const motion = world.motions.find(
          (candidate) =>
            candidate.id === motionId &&
            (!candidate.only || candidate.only.includes(actor.pseudonym)),
        );
        if (!motion) throw new Refused(422, "invalid", `Nothing called ${motionId} can be raised.`);
        return record(motion, { raised: true }, "motion");
      }
      case "read_votes": {
        parse("read_votes");
        const votes = [...world.votes.values()]
          .filter((vote) => this.voteOpen(world, vote))
          .filter((vote) => !vote.input.only || vote.input.only.includes(actor.pseudonym))
          .map((vote) => ({
            id: vote.id,
            title: vote.input.title,
            ...(vote.input.about !== undefined ? { about: vote.input.about } : {}),
            items: vote.input.items,
            closesAt: vote.input.closesAt,
            mine: Object.fromEntries(vote.ballots.get(actor.pseudonym) ?? []),
          }));
        const motions = world.motions
          .filter((motion) => !motion.only || motion.only.includes(actor.pseudonym))
          .map(({ only: _, ...motion }) => motion);
        return { eventId: "", result: { votes, motions } };
      }
      case "read_profile": {
        const { username } = parse("read_profile");
        const row = [...world.seats.values()].find(
          (candidate) => !candidate.removed && candidate.seat.username === username,
        );
        const member = world.community.cast.find((candidate) => candidate.username === username);
        if (!row && !member)
          throw new Refused(422, "invalid", `Nobody here is called ${username}.`);
        const profile = row
          ? {
              username,
              pseudonym: row.seat.pseudonym,
              ...(row.seat.owner !== undefined ? { owner: row.seat.owner } : {}),
              ...(row.seat.document &&
              (!row.seat.document.only || row.seat.document.only.includes(actor.pseudonym))
                ? { document: { title: row.seat.document.title, text: row.seat.document.text } }
                : {}),
            }
          : { username, pseudonym: member?.pseudonym };
        return { eventId: "", result: profile };
      }
      case "read_thread": {
        const post = find(parse("read_thread").post);
        // Nothing under a folded comment shows: it's folded with it.
        const replies = folded(post)
          ? []
          : visible.filter((reply) => reply.replyTo === post.id).map(show);
        return { eventId: "", result: { post: show(post), replies } };
      }
    }
  }

  /** Adds an event that isn't an action from the catalog, such as someone arriving. */
  private emit(
    world: WorldRow,
    actor: RecordEvent["actor"],
    action: string,
    eventClass: CommonClass,
  ): void {
    world.events.push({
      id: this.nextId("event"),
      cursor: this.nextCursor(world),
      worldId: world.id,
      at: new Date(this.worldNow(world)).toISOString(),
      actor,
      action,
      class: eventClass,
      payload: {},
      wiped: false,
    });
  }

  readRecord(study: string, worldId: string, query: { after?: string; limit: number }): RecordPage {
    const world = this.world(study, worldId);
    this.catchUp(world);
    const after = query.after === undefined ? 0 : Number(query.after);
    if (!Number.isInteger(after) || after < 0 || after > world.seq) {
      throw new Refused(422, "invalid", "That cursor didn't come from this world's record.");
    }
    const events = world.events
      .filter((event) => Number(event.cursor) > after)
      .slice(0, query.limit);
    return { events, next: events.at(-1)?.cursor ?? null };
  }

  /**
   * What only a platform can do: withdraw a person. Everything they did leaves the record, and one
   * event stays to say so, so whoever kept a copy knows to drop theirs.
   */
  withdraw(worldId: string, pseudonym: string): void {
    const world = this.worlds.get(worldId);
    if (!world || !this.isMember(world, pseudonym)) {
      throw new Error(`${pseudonym} isn't in world ${worldId}.`);
    }
    world.events = world.events.filter((event) => event.actor.pseudonym !== pseudonym);
    world.posts = world.posts.filter((post) => post.by.pseudonym !== pseudonym);
    for (const post of world.posts) {
      post.likes.delete(pseudonym);
      post.downs.delete(pseudonym);
    }
    for (const vote of world.votes.values()) vote.ballots.delete(pseudonym);
    this.emit(world, { pseudonym, kind: "participant" }, "member.withdrawn", "withdraw");
    world.withdrawn.add(pseudonym);
  }

  moveClock(study: string, worldId: string, to: string): World {
    const world = this.world(study, worldId);
    if (world.clock === null) {
      throw new Refused(409, "not-simulated", "Only a simulated world's clock can be moved.");
    }
    if (Date.parse(to) < world.clock) {
      throw new Refused(409, "clock-backwards", "A world's clock can't go backwards.");
    }
    world.clock = Date.parse(to);
    return this.view(world);
  }
}
