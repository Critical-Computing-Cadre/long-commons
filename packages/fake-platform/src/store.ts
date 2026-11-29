import type {
  JoinLink,
  NewJoinLink,
  NewWorld,
  RefusalCode,
  World,
  WorldState,
} from "@long-commons/contract";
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

interface WorldRow {
  id: string;
  study: string;
  community: Community;
  input: NewWorld;
  paused: boolean;
  closed: boolean;
  participants: string[];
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
  private readonly offsetMs: number;
  private counter = 0;

  constructor(start?: Date) {
    this.offsetMs = start ? start.getTime() - Date.now() : 0;
  }

  /** The platform's present, for worlds with real people in them. */
  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}_${this.counter}`;
  }

  private worldNow(_world: WorldRow): number {
    return this.now().getTime();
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
    return {
      ...world.input,
      id: world.id,
      state: this.state(world),
      people: world.participants.length,
      seats: 0,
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
    const world: WorldRow = {
      id: this.nextId("world"),
      study,
      community,
      input,
      paused: false,
      closed: false,
      participants: [],
    };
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
    const state = this.state(world);
    if (state !== "open") throw new Error(`World ${worldId} is ${state}, and isn't taking people.`);
    const pseudonym = this.nextId("p");
    world.participants.push(pseudonym);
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
}
