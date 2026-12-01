import type { CatalogAction, SeatKind } from "@long-commons/contract";
import type { Traits } from "@long-commons/norms";
import type { GateResult } from "../gate/gate.ts";

/** One visit by one member: what it is, what it can do, and the two ways through the gate. */
export interface Turn {
  seat: { id: string; username: string; kind: SeatKind };
  worldId: string;
  persona: string;
  goals: string[];
  /** The soft limits of its mandate, as it's told them. Absent or empty when it has none. */
  instructions?: string[];
  /** For a person who owns a delegate: the delegate's username. */
  owns?: string;
  /** A rule-following stand-in's type and thresholds. */
  traits?: Traits;
  /** The world's present. */
  now: Date;
  /** How many things it may try to do this turn. Looking is free. */
  acts: number;
  /** True on this seat's first turn in its world. */
  first: boolean;
  catalog: CatalogAction[];
  /** All of a turn's chance comes from here, so a run repeats. */
  rng: () => number;
  look(action: string, input: Record<string, unknown>): Promise<GateResult>;
  act(action: string, input: Record<string, unknown>): Promise<GateResult>;
}

/** Whatever decides what a member does with a turn: a script, or a model. */
export interface Mind {
  takeTurn(turn: Turn): Promise<void>;
}

/** Numbers from 0 up to 1 that depend only on the seed. It lives with the rules now. */
export { rng } from "@long-commons/norms";
