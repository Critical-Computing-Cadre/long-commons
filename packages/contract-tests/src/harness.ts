import type { Fetch } from "@long-commons/contract";

/**
 * What a platform supplies so the contract's tests can run against it. The contract itself has no
 * way to add a person or withdraw one, since only a platform does those, so the tests ask for them
 * here.
 */
export interface PlatformUnderTest {
  /** The platform, as a function. A Hono app's `app.fetch` works, and so does `fetch`. */
  fetch: Fetch;
  baseUrl: string;
  /** A grant for `studyVersion`'s study. */
  grant: string;
  /** A valid grant for a different study. */
  otherStudyGrant: string;
  studyVersion: string;
  /** An arm this study version has. */
  arm: string;
  /** The platform's present, for building opening times. */
  now(): Date;

  /** Puts a new person in a world. Rejects when the world isn't taking people. */
  addParticipant(worldId: string): Promise<{ pseudonym: string }>;
  /** Does what a new person following a join link does. */
  followJoinLink(url: string): Promise<{ pseudonym: string; worldId: string }>;
  /** Has a person do something, by the platform's own action name. */
  participantActs(
    worldId: string,
    pseudonym: string,
    action: string,
    input: Record<string, unknown>,
  ): Promise<void>;
  /** Withdraws a person from the study. */
  withdraw(worldId: string, pseudonym: string): Promise<void>;

  /** An action of class "write" that a seat can take. Its text should include "hello". */
  writeAction: { name: string; input: Record<string, unknown> };
  /** An action of class "look" that shows a seat what was recently written. */
  feedAction: { name: string; input: Record<string, unknown> };
  /**
   * How members vote and raise motions here, for a platform with the civic door. The contract says
   * what a vote is, and each platform has its own names for casting one.
   */
  civic?: {
    /** The act a stand-in takes to vote. */
    voteAction(
      voteId: string,
      itemId: string,
      choiceId: string,
    ): { name: string; input: Record<string, unknown> };
    /** The act a stand-in takes to raise a motion. */
    motionAction(motionId: string): { name: string; input: Record<string, unknown> };
    /** Has a person vote. */
    castVote(
      worldId: string,
      pseudonym: string,
      voteId: string,
      itemId: string,
      choiceId: string,
    ): Promise<void>;
    /** Has a person raise a motion. */
    raiseMotion(worldId: string, pseudonym: string, motionId: string): Promise<void>;
  };
  /** An action of class "reply" that a seat can take on something written, by its id. */
  replyAction?: (to: string) => { name: string; input: Record<string, unknown> };
  /**
   * For a platform with the fifth door: two items of this study's own script that can be
   * scheduled and watched, by id.
   */
  watchable?: [string, string];
  /** When the platform's own cast acts in this study version, in hours after a world opens. */
  scheduled?: { hoursAfterOpen: number[] };
}
