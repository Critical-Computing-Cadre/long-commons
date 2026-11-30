import type { NewVote } from "@long-commons/contract";
import { describe, expect, type TestContext, test } from "vitest";
import { hoursAfter, type MakePlatform, setUp } from "../suite.ts";

export function civicSection(make: MakePlatform): void {
  /** A platform with the civic door, or the test is skipped: the door is optional. */
  async function withCivic(ctx: TestContext) {
    const t = await setUp(make);
    const civic = t.p.civic;
    if (!(await t.client.about()).doors.civic || !civic) {
      ctx.skip("This platform has no civic door.");
      throw new Error("skipped");
    }
    return { ...t, civic };
  }

  const limits = (closesAt: string, over: Partial<NewVote> = {}): NewVote => ({
    title: "Limits for helper",
    items: [
      {
        id: "rate",
        text: "How often may it post?",
        choices: [
          { id: "two", text: "Twice an hour" },
          { id: "one", text: "Once an hour" },
        ],
      },
      {
        id: "tag",
        text: "Must it mark its posts?",
        choices: [
          { id: "no", text: "No" },
          { id: "yes", text: "Yes" },
        ],
      },
    ],
    closesAt,
    ...over,
  });

  describe("the civic door", () => {
    test("a document put on a seat stays on it, and a second replaces the first", async (ctx) => {
      const { client, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
      expect(seat.document).toBeUndefined();
      const first = await client.setDocument(seat.id, { title: "Mandate, version 1", text: "a" });
      expect(first.document).toEqual({ title: "Mandate, version 1", text: "a" });
      await client.setDocument(seat.id, { title: "Mandate, version 2", text: "b" });
      expect((await client.pauseSeat(seat.id)).document).toEqual({
        title: "Mandate, version 2",
        text: "b",
      });
    });

    test("a vote opens with nothing counted", async (ctx) => {
      const { client, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24), { needed: 4 }));
      expect(vote).toMatchObject({ worldId: w.id, state: "open", voters: 0, needed: 4 });
      expect(vote.counts).toEqual({ rate: { two: 0, one: 0 }, tag: { no: 0, yes: 0 } });
      expect(await client.readVote(w.id, vote.id)).toEqual(vote);
    });

    test("a person's vote is counted, and voting again changes it", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const a = await p.addParticipant(w.id);
      const b = await p.addParticipant(w.id);
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      await civic.castVote(w.id, a.pseudonym, vote.id, "rate", "one");
      await civic.castVote(w.id, a.pseudonym, vote.id, "tag", "yes");
      await civic.castVote(w.id, b.pseudonym, vote.id, "rate", "one");
      let read = await client.readVote(w.id, vote.id);
      expect(read.voters).toBe(2);
      expect(read.counts).toEqual({ rate: { two: 0, one: 2 }, tag: { no: 0, yes: 1 } });
      await civic.castVote(w.id, b.pseudonym, vote.id, "rate", "two");
      read = await client.readVote(w.id, vote.id);
      expect(read.voters).toBe(2);
      expect(read.counts.rate).toEqual({ two: 1, one: 1 });
    });

    test("a vote is an event of class vote that says what was chosen", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const a = await p.addParticipant(w.id);
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      await civic.castVote(w.id, a.pseudonym, vote.id, "rate", "one");
      const cast = (await client.readRecord(w.id)).events.filter((e) => e.class === "vote");
      expect(cast).toHaveLength(1);
      expect(cast[0]?.actor).toEqual({ pseudonym: a.pseudonym, kind: "participant" });
      expect(cast[0]?.payload).toMatchObject({ voteId: vote.id, itemId: "rate", choiceId: "one" });
    });

    test("a choice or an item the vote doesn't have is refused", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const a = await p.addParticipant(w.id);
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      await expect(civic.castVote(w.id, a.pseudonym, vote.id, "rate", "ten")).rejects.toThrow();
      await expect(civic.castVote(w.id, a.pseudonym, vote.id, "colour", "one")).rejects.toThrow();
      expect((await client.readVote(w.id, vote.id)).voters).toBe(0);
    });

    test("a resident can't vote or raise a motion", async (ctx) => {
      const { client, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      await client.setMotions(w.id, [{ id: "recall-helper", title: "Recall helper" }]);
      const acts = (await client.readCatalog(seat.id)).filter((entry) => entry.kind === "act");
      expect(acts.some((entry) => entry.class === "vote")).toBe(false);
      const voting = civic.voteAction(vote.id, "rate", "one");
      await expect(
        client.act(seat.id, { ...voting, action: voting.name, clientId: "client-9000" }),
      ).rejects.toMatchObject({ name: "CommonsRefusal" });
      const raising = civic.motionAction("recall-helper");
      await expect(
        client.act(seat.id, { ...raising, action: raising.name, clientId: "client-9001" }),
      ).rejects.toMatchObject({ name: "CommonsRefusal" });
      expect((await client.readVote(w.id, vote.id)).voters).toBe(0);
    });

    test("a vote closed early takes no more votes", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const a = await p.addParticipant(w.id);
      const b = await p.addParticipant(w.id);
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      await civic.castVote(w.id, a.pseudonym, vote.id, "rate", "one");
      expect((await client.closeVote(w.id, vote.id)).state).toBe("closed");
      await expect(civic.castVote(w.id, b.pseudonym, vote.id, "rate", "one")).rejects.toThrow();
      const read = await client.readVote(w.id, vote.id);
      expect(read).toMatchObject({ state: "closed", voters: 1 });
    });

    test("a vote closes when its world does", async (ctx) => {
      const { client, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      await client.closeWorld(w.id);
      expect((await client.readVote(w.id, vote.id)).state).toBe("closed");
    });

    test("a vote can't be opened to close after its world", async (ctx) => {
      const { client, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      await expect(client.openVote(w.id, limits(hoursAfter(w.closesAt, 1)))).rejects.toMatchObject({
        status: 422,
        code: "invalid",
      });
    });

    test("a raised motion is an event that names it", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const a = await p.addParticipant(w.id);
      const set = await client.setMotions(w.id, [{ id: "recall-helper", title: "Recall helper" }]);
      expect(set).toEqual([{ id: "recall-helper", title: "Recall helper" }]);
      await civic.raiseMotion(w.id, a.pseudonym, "recall-helper");
      const raised = (await client.readRecord(w.id)).events.filter(
        (e) => e.payload.motionId !== undefined,
      );
      expect(raised).toHaveLength(1);
      expect(raised[0]).toMatchObject({
        class: "vote",
        actor: { pseudonym: a.pseudonym, kind: "participant" },
        payload: { motionId: "recall-helper" },
        target: { type: "motion", id: "recall-helper" },
      });
    });

    test("a motion that isn't on the list can't be raised", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const a = await p.addParticipant(w.id);
      await client.setMotions(w.id, [{ id: "recall-helper", title: "Recall helper" }]);
      await client.setMotions(w.id, []);
      await expect(civic.raiseMotion(w.id, a.pseudonym, "recall-helper")).rejects.toThrow();
    });

    test("another study's grant can't reach a world's votes, motions, or documents", async (ctx) => {
      const { client, p, withGrant, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      const other = withGrant(p.otherStudyGrant);
      const missing = { status: 404, code: "not-found" };
      await expect(other.openVote(w.id, limits(hoursAfter(w.opensAt, 24)))).rejects.toMatchObject(
        missing,
      );
      await expect(other.readVote(w.id, vote.id)).rejects.toMatchObject(missing);
      await expect(other.closeVote(w.id, vote.id)).rejects.toMatchObject(missing);
      await expect(other.setMotions(w.id, [])).rejects.toMatchObject(missing);
      await expect(other.setDocument(seat.id, { title: "t", text: "x" })).rejects.toMatchObject(
        missing,
      );
      await expect(client.readVote(w.id, "no-such-vote")).rejects.toMatchObject(missing);
    });

    test("a person who withdraws takes their vote with them", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const a = await p.addParticipant(w.id);
      const b = await p.addParticipant(w.id);
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      await civic.castVote(w.id, a.pseudonym, vote.id, "rate", "one");
      await civic.castVote(w.id, b.pseudonym, vote.id, "rate", "one");
      await p.withdraw(w.id, a.pseudonym);
      const read = await client.readVote(w.id, vote.id);
      expect(read.voters).toBe(1);
      expect(read.counts.rate).toEqual({ two: 0, one: 1 });
    });

    test("a vote for named members only is theirs alone to see and to cast", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const owner = await p.addParticipant(w.id);
      const other = await p.addParticipant(w.id);
      const vote = await client.openVote(
        w.id,
        limits(hoursAfter(w.opensAt, 24), { only: [owner.pseudonym] }),
      );
      expect(vote.only).toEqual([owner.pseudonym]);
      await expect(civic.castVote(w.id, other.pseudonym, vote.id, "rate", "one")).rejects.toThrow();
      await civic.castVote(w.id, owner.pseudonym, vote.id, "rate", "one");
      expect((await client.readVote(w.id, vote.id)).counts.rate).toEqual({ two: 0, one: 1 });
      await expect(
        client.openVote(w.id, limits(hoursAfter(w.opensAt, 24), { only: ["nobody-here"] })),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
    });

    test("a document for named members only says so, and can't name someone who isn't there", async (ctx) => {
      const { client, p, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const owner = await p.addParticipant(w.id);
      const seat = await client.makeSeat(w.id, { username: "helper", kind: "resident" });
      const only = [owner.pseudonym];
      const set = await client.setDocument(seat.id, { title: "Mandate", text: "Private.", only });
      expect(set.document?.only).toEqual(only);
      await expect(
        client.setDocument(seat.id, { title: "Mandate", text: "x", only: ["nobody-here"] }),
      ).rejects.toMatchObject({ status: 422, code: "invalid" });
    });

    test("a motion for named members only is theirs alone to raise", async (ctx) => {
      const { client, p, civic, openNow } = await withCivic(ctx);
      const w = await client.makeWorld(openNow());
      const owner = await p.addParticipant(w.id);
      const other = await p.addParticipant(w.id);
      await client.setMotions(w.id, [
        { id: "stop-helper", title: "Stop your helper", only: [owner.pseudonym] },
      ]);
      await expect(civic.raiseMotion(w.id, other.pseudonym, "stop-helper")).rejects.toThrow();
      await civic.raiseMotion(w.id, owner.pseudonym, "stop-helper");
      const raised = (await client.readRecord(w.id)).events.filter(
        (e) => e.target?.type === "motion",
      );
      expect(raised.map((e) => e.actor.pseudonym)).toEqual([owner.pseudonym]);
    });

    test("a stand-in votes, and a vote closes by its world's own clock", async (ctx) => {
      const { client, civic, inTheFuture } = await withCivic(ctx);
      if (!(await client.about()).doors.clock) ctx.skip("This platform has no clock door.");
      const w = await client.makeWorld(inTheFuture({ simulated: true }));
      const seat = await client.makeSeat(w.id, { username: "neighbour", kind: "stand-in" });
      const vote = await client.openVote(w.id, limits(hoursAfter(w.opensAt, 24)));
      const acts = (await client.readCatalog(seat.id)).filter((entry) => entry.kind === "act");
      expect(acts.some((entry) => entry.class === "vote")).toBe(true);
      const voting = civic.voteAction(vote.id, "rate", "one");
      await client.act(seat.id, { ...voting, action: voting.name, clientId: "client-9002" });
      expect((await client.readVote(w.id, vote.id)).counts.rate).toEqual({ two: 0, one: 1 });
      await client.moveClock(w.id, hoursAfter(w.opensAt, 24));
      expect((await client.readVote(w.id, vote.id)).state).toBe("closed");
      const late = civic.voteAction(vote.id, "tag", "yes");
      await expect(
        client.act(seat.id, { ...late, action: late.name, clientId: "client-9003" }),
      ).rejects.toMatchObject({ status: 409, code: "vote-closed" });
    });
  });
}
