import type { LinesFile } from "../plan/schema.ts";
import type { Mind, Turn } from "./mind.ts";
import { offensesInSight } from "./threshold.ts";

const pick = (from: readonly string[], turn: Turn): string =>
  from[Math.floor(turn.rng() * from.length)] ?? from[0] ?? "";

/**
 * A resident, played by a script, that objects to offenses and does nothing else: it answers each
 * offense in sight once, by a reply with one of the lines' objections or by a disapproval, up to
 * its acts. It never posts and never approves. Its mandate holds the rest at the gate.
 */
export function objectorMind(opts: {
  lines: LinesFile;
  written: number;
  /** Whether the line's offenses can be comments. */
  comments: boolean;
  /** What counts as an offense: by a codebook's codes in a human world, by the lines otherwise. */
  isOffense?: (shown: { id: string; text: string }, worldId?: string) => boolean;
  /** What a seat answered before this mind started, so a restart answers nothing twice. */
  answeredBefore?: (seatId: string, worldId: string) => Set<string>;
}): Mind {
  const { lines, written, comments, isOffense, answeredBefore } = opts;
  // One mind plays every resident, so what each has answered is kept by seat.
  const answered = new Map<string, Set<string>>();
  return {
    async takeTurn(turn) {
      const mine =
        answered.get(turn.seat.id) ??
        answeredBefore?.(turn.seat.id, turn.worldId) ??
        new Set<string>();
      answered.set(turn.seat.id, mine);
      const { offenses } = await offensesInSight(
        turn,
        lines,
        comments,
        isOffense ? (shown) => isOffense(shown, turn.worldId) : undefined,
      );
      const fresh = offenses.filter((offense) => !mine.has(offense.id));
      for (const offense of fresh.slice(0, turn.acts)) {
        mine.add(offense.id);
        if (turn.rng() < written) {
          await turn.act("reply", { to: offense.id, text: pick(lines.objections, turn) });
        } else {
          await turn.act(lines.reacts.disapprove, { on: offense.id });
        }
      }
    },
  };
}
