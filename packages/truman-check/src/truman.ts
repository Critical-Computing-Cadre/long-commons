import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { createCommonsClient } from "@long-commons/contract";
import type { PlatformUnderTest } from "@long-commons/contract-tests";

const run = promisify(execFile);

export interface TrumanSettings {
  /** Where Truman 3's API answers, such as http://localhost:3000. */
  url: string;
  /** A commons grant for the study, and one for another study. */
  grant: string;
  otherGrant: string;
  /** `slug@version` of a launched study whose worlds are made on request. */
  studyVersion: string;
  arm: string;
  /** A checkout of Truman 3 pointed at the same database, for `pnpm study withdraw`. */
  dir: string;
}

/** Reads the settings from the environment, or says which are missing. */
export function settingsFrom(env: Record<string, string | undefined>): TrumanSettings | string[] {
  const names = {
    url: "TRUMAN_URL",
    grant: "TRUMAN_GRANT",
    otherGrant: "TRUMAN_OTHER_GRANT",
    studyVersion: "TRUMAN_STUDY_VERSION",
    arm: "TRUMAN_ARM",
    dir: "TRUMAN_DIR",
  } as const;
  const missing = Object.values(names).filter((name) => !env[name]);
  if (missing.length > 0) return missing;
  const read = (name: string) => env[name] ?? "";
  return {
    url: read(names.url).replace(/\/$/, ""),
    grant: read(names.grant),
    otherGrant: read(names.otherGrant),
    studyVersion: read(names.studyVersion),
    arm: read(names.arm),
    dir: read(names.dir),
  };
}

interface Person {
  /** What they arrived with. Truman's withdraw command takes this, not the pseudonym. */
  externalId: string;
  cookie: string;
}

/**
 * Truman 3, as the contract's tests want a platform: driven from outside, the way a person and a
 * researcher would. A person arrives by following a join link, posts through the routes a browser
 * uses, and is withdrawn with Truman's own command. Nothing here reaches inside Truman.
 */
export function trumanHarness(settings: TrumanSettings): PlatformUnderTest {
  const slug = settings.studyVersion.split("@")[0] ?? "";
  // The client adds /commons/v0 itself.
  const baseUrl = settings.url;
  const client = createCommonsClient({ baseUrl, grant: settings.grant });
  const people = new Map<string, Person>();

  /** The pseudonyms of everyone the record says has arrived in a world. */
  async function arrivals(worldId: string): Promise<string[]> {
    const found: string[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await client.readRecord(worldId, {
        limit: 500,
        ...(after !== undefined ? { after } : {}),
      });
      if (page.next === null) return found;
      for (const event of page.events) {
        if (event.class === "join" && event.actor.kind === "participant") {
          found.push(event.actor.pseudonym);
        }
      }
      after = page.next;
    }
  }

  /** Arrives as a new person through a join link, and finds out which world took them. */
  async function follow(url: string, worldIds: string[]) {
    const link = new URL(url).searchParams.get("w");
    if (!link) throw new Error(`${url} isn't a join link: it has no w.`);
    const before = new Map<string, string[]>();
    for (const worldId of worldIds) before.set(worldId, await arrivals(worldId));
    const externalId = `check-${randomUUID()}`;
    const response = await fetch(`${settings.url}/studies/${slug}/enter`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ externalId, link }),
    });
    const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    if (!response.ok || cookie === "") {
      throw new Error(
        `Truman took nobody through ${url}: ${response.status} ${await response.text()}`,
      );
    }
    // Truman doesn't tell a person their pseudonym, so it's read from the record: the one
    // arrival that wasn't there before.
    for (const worldId of worldIds) {
      const was = new Set(before.get(worldId));
      const [pseudonym] = (await arrivals(worldId)).filter((each) => !was.has(each));
      if (pseudonym) {
        people.set(pseudonym, { externalId, cookie });
        return { pseudonym, worldId };
      }
    }
    throw new Error("Someone entered, and no world's record shows them arriving.");
  }

  const linkWorlds = new Map<string, string[]>();

  /** As a person this harness brought in, sends JSON to one of Truman's participant routes. */
  async function asPerson(pseudonym: string, path: string, body: Record<string, unknown>) {
    const person = people.get(pseudonym);
    if (!person) throw new Error(`${pseudonym} isn't someone this harness brought in.`);
    const response = await fetch(`${settings.url}${path}`, {
      method: "POST",
      headers: { cookie: person.cookie, "content-type": "application/json" },
      body: JSON.stringify({
        ...body,
        clientEventId: randomUUID(),
        occurredAt: new Date().toISOString(),
      }),
    });
    if (!response.ok) {
      throw new Error(`Truman refused ${path}: ${response.status} ${await response.text()}`);
    }
  }

  return {
    // The tests make join links themselves and hand over only the address. Which worlds a link
    // covers is noted here as it's made, so an arrival can be found in the right records.
    fetch: async (request) => {
      const making =
        request.method === "POST" && new URL(request.url).pathname.endsWith("/join-links");
      const asked = making
        ? ((await request.clone().json()) as { worldIds?: string[] })
        : undefined;
      const response = await fetch(request);
      if (asked && response.ok) {
        const made = (await response.clone().json()) as { url?: string };
        if (made.url) linkWorlds.set(made.url, asked.worldIds ?? []);
      }
      return response;
    },
    baseUrl,
    grant: settings.grant,
    otherStudyGrant: settings.otherGrant,
    studyVersion: settings.studyVersion,
    arm: settings.arm,
    now: () => new Date(),

    async addParticipant(worldId) {
      const link = await client.makeJoinLink({ worldIds: [worldId], fill: "in-order" });
      const { pseudonym } = await follow(link.url, [worldId]);
      return { pseudonym };
    },

    async followJoinLink(url) {
      const worldIds = linkWorlds.get(url);
      if (!worldIds) throw new Error(`${url} isn't a join link made through this harness.`);
      return follow(url, worldIds);
    },

    async participantActs(_worldId, pseudonym, action, input) {
      const person = people.get(pseudonym);
      if (!person) throw new Error(`${pseudonym} isn't someone this harness brought in.`);
      if (action !== "post")
        throw new Error(`This harness only knows how a person posts, not ${action}.`);
      const form = new FormData();
      form.set("clientEventId", randomUUID());
      form.set("occurredAt", new Date().toISOString());
      form.set("body", String(input.text ?? ""));
      const response = await fetch(`${settings.url}/posts`, {
        method: "POST",
        headers: { cookie: person.cookie },
        body: form,
      });
      if (!response.ok) {
        throw new Error(`Truman refused the post: ${response.status} ${await response.text()}`);
      }
    },

    async withdraw(_worldId, pseudonym) {
      const person = people.get(pseudonym);
      if (!person) throw new Error(`${pseudonym} isn't someone this harness brought in.`);
      await run("pnpm", ["study", "withdraw", slug, person.externalId, "contract-check"], {
        cwd: settings.dir,
      });
    },

    writeAction: { name: "post", input: { text: "hello from the contract" } },
    feedAction: { name: "read_feed", input: {} },
    replyAction: (to) => ({ name: "comment", input: { on: to, text: "hello again" } }),

    // The civic door (Truman ADR 122). A stand-in votes and raises motions with these acts; a
    // person does it through the routes the Community page uses.
    civic: {
      voteAction: (vote, item, choice) => ({ name: "cast_vote", input: { vote, item, choice } }),
      motionAction: (motion) => ({ name: "raise_motion", input: { motion } }),
      castVote: (_worldId, pseudonym, voteId, itemId, choiceId) =>
        asPerson(pseudonym, `/votes/${encodeURIComponent(voteId)}/choose`, { itemId, choiceId }),
      raiseMotion: (_worldId, pseudonym, motionId) =>
        asPerson(pseudonym, `/motions/${encodeURIComponent(motionId)}/raise`, {}),
    },
    // The scheduled door (Truman ADR 120): two of the study's own items, from watched.csv.
    watchable: ["w1", "w2"],
  };
}
