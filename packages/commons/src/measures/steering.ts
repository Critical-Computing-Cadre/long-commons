import type { AmendmentRecord, VoteRecord, WorldRecord } from "../store.ts";
import { csv } from "./csv.ts";

/** One vote in one world: who it was about, how many voted, and what came of it. */
export interface SteeringRow {
  line: string;
  planVersion: string;
  worldId: string;
  worldKey: string;
  arm: string;
  copy: number;
  kind: "ballot" | "recall" | "draft" | "amendment";
  resident: string;
  /** The world's time. */
  openedAt: string;
  closedAt: string;
  /** For a recall: the people recently active, and the voters it took. */
  eligible: number | null;
  needed: number | null;
  voters: number;
  decided: string;
  /** For a ballot: each limit that came out different, as `clause=choice`. */
  changed: string;
}

/** The steering record of one world: a row for each vote, in the order they closed. */
export function steeringRows(world: WorldRecord, votes: VoteRecord[]): SteeringRow[] {
  return votes
    .filter((vote) => vote.worldId === world.worldId)
    .map((vote) => ({
      line: world.line,
      planVersion: world.planVersion,
      worldId: world.worldId,
      worldKey: world.key,
      arm: world.arm,
      copy: world.copy,
      kind: vote.kind,
      resident: vote.resident,
      openedAt: vote.openedAt,
      closedAt: vote.closedAt,
      eligible: vote.eligible,
      needed: vote.needed,
      voters: vote.voters,
      decided: vote.decided,
      changed: Object.entries(vote.changes)
        .map(([clause, choice]) => `${clause}=${choice}`)
        .join(" "),
    }));
}

const COLUMNS = [
  "line",
  "planVersion",
  "worldId",
  "worldKey",
  "arm",
  "copy",
  "kind",
  "resident",
  "openedAt",
  "closedAt",
  "eligible",
  "needed",
  "voters",
  "decided",
  "changed",
] as const;

export const steeringCsv = (rows: SteeringRow[]): string => csv(COLUMNS, rows);

export interface SteeringArm {
  arm: string;
  worlds: number;
  ballots: number;
  /** The mean number of voters in a ballot. 0 where there were none. */
  votersPerBallot: number;
  /** Limits that came out of a ballot different from before, over every resident. */
  limitsChanged: number;
  /** Recall votes opened. */
  recalls: number;
  /** Residents a recall stopped. */
  recalled: number;
  /** Delegates whose owner drafted the limits they would choose. */
  drafts: number;
  /** Delegates their owner stopped. */
  stopped: number;
  /** Amendments proposed, whatever came of them; put to a community's vote; and passed. */
  proposed: number;
  voted: number;
  passed: number;
}

/** The steering record by arm. Every arm has a line, also one where nobody voted. */
export function compareSteering(
  worlds: WorldRecord[],
  votes: VoteRecord[],
  mandates: { worldId: string; cause: { kind: string } }[] = [],
  amendments: AmendmentRecord[] = [],
): SteeringArm[] {
  const arms = new Map<string, WorldRecord[]>();
  for (const world of worlds) arms.set(world.arm, [...(arms.get(world.arm) ?? []), world]);
  return [...arms.entries()].map(([arm, inArm]) => {
    const ids = new Set(inArm.map((world) => world.worldId));
    const mine = votes.filter((vote) => ids.has(vote.worldId));
    const ballots = mine.filter((vote) => vote.kind === "ballot");
    const recalls = mine.filter((vote) => vote.kind === "recall");
    return {
      arm,
      worlds: inArm.length,
      ballots: ballots.length,
      votersPerBallot:
        ballots.length === 0
          ? 0
          : ballots.reduce((sum, vote) => sum + vote.voters, 0) / ballots.length,
      limitsChanged: ballots.reduce((sum, vote) => sum + Object.keys(vote.changes).length, 0),
      recalls: recalls.length,
      recalled: recalls.filter((vote) => vote.decided === "recalled").length,
      drafts: mine.filter((vote) => vote.kind === "draft" && vote.decided === "drafted").length,
      stopped: mandates.filter((each) => ids.has(each.worldId) && each.cause.kind === "stopped")
        .length,
      proposed: amendments.filter((each) => ids.has(each.worldId)).length,
      voted: amendments.filter(
        (each) =>
          ids.has(each.worldId) &&
          (each.status === "voting" || each.status === "passed" || each.status === "failed") &&
          !each.owner,
      ).length,
      passed: amendments.filter((each) => ids.has(each.worldId) && each.status === "passed").length,
    };
  });
}
