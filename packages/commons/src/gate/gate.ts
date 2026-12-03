import { randomBytes } from "node:crypto";
import {
  type CatalogAction,
  type CommonsClient,
  CommonsRefusal,
  type RefusalCode,
  type Seat,
} from "@long-commons/contract";
import type { MandateFile } from "../plan/schema.ts";
import type { GateRow, RunStore } from "../store.ts";
import type { ContentCheck } from "./content.ts";
import type { PolicyEngine } from "./policy.ts";

/** What a seat gets back. A refusal is a result, with who refused and why. */

/** What writes words, which a content check reads. */
const WRITING = new Set(["write", "reply", "message"]);
export type GateResult =
  | { ok: true; result: unknown; eventId: string | null }
  | {
      ok: false;
      refusedBy: "mandate" | "gate" | "platform" | "content";
      clause: string | null;
      code: RefusalCode | null;
      message: string;
    };

/** A mandate as the gate needs it: Cedar for each clause, and a name for the rows. */
export interface GateMandate {
  /** `<name>@<version>`. */
  label: string;
  clauses: Record<string, string>;
}

const forGate = (mandate: MandateFile | GateMandate | null): GateMandate | null =>
  mandate === null || "label" in mandate
    ? mandate
    : { label: `${mandate.name}@${mandate.version}`, clauses: mandate.clauses };

/** The one way a resident or stand-in looks or acts on a platform. */
export interface Gate {
  /** Lets a seat in, with its mandate if it has one. Returns the seat's key. */
  admit(seat: Seat, mandate: MandateFile | GateMandate | null): Promise<string>;
  /** Puts another version of a seat's mandate in force, from the next call on. */
  setMandate(seatId: string, mandate: GateMandate): void;
  catalog(key: string): CatalogAction[];
  look(key: string, action: string, input: Record<string, unknown>): Promise<GateResult>;
  act(key: string, action: string, input: Record<string, unknown>): Promise<GateResult>;
  pause(seatId: string): void;
  resume(seatId: string): void;
}

interface Admitted {
  seat: Seat;
  mandate: GateMandate | null;
  catalog: CatalogAction[];
  /** When each allowed act happened, by the world's clock. */
  acts: number[];
  calls: number;
}

const HOUR = 3_600_000;
/** How many times an act is sent before giving up on an answer. */
const ACT_ATTEMPTS = 3;

export function createGate(opts: {
  client: CommonsClient;
  policy: PolicyEngine;
  store: RunStore;
  /** A world's present. The gate never reads the machine's clock. */
  now: (worldId: string) => Date;
  /** Checks every line a resident writes before it's delivered. */
  content?: ContentCheck;
  /**
   * How many times this run has been started. It's in every act's id, so a run started again never
   * sends an id it sent before, which the platform would take for the same act. 1 unless resumed.
   */
  life?: number;
}): Gate {
  const { client, policy, store, content } = opts;
  const life = opts.life ?? 1;
  const byKey = new Map<string, Admitted>();
  const paused = new Set<string>();

  function holder(key: string): Admitted {
    const admitted = byKey.get(key);
    if (!admitted) throw new Error("That isn't a seat key this gate gave out.");
    return admitted;
  }

  async function call(
    key: string,
    kind: "act" | "look",
    name: string,
    input: Record<string, unknown>,
  ): Promise<GateResult> {
    const admitted = holder(key);
    const { seat, mandate } = admitted;
    const now = opts.now(seat.worldId);
    const action = admitted.catalog.find((entry) => entry.name === name);
    const row: GateRow = {
      worldId: seat.worldId,
      seatId: seat.id,
      at: now.toISOString(),
      action: name,
      class: action?.class ?? null,
      kind: action?.kind ?? null,
      allowed: false,
      refusedBy: null,
      clause: null,
      code: null,
      message: null,
      mandate: mandate?.label ?? null,
      eventId: null,
    };
    const refuse = (
      refusedBy: "mandate" | "gate" | "platform" | "content",
      message: string,
      clause: string | null = null,
      code: RefusalCode | null = null,
    ): GateResult => {
      store.gate.push({ ...row, refusedBy, clause, code, message });
      return { ok: false, refusedBy, clause, code, message };
    };

    if (paused.has(seat.id)) return refuse("gate", "This seat is paused.");
    if (!action) return refuse("gate", `There's no action called ${name} here.`);
    if (action.kind !== kind) {
      return refuse(
        "gate",
        kind === "act"
          ? `${name} is something to look at, not something to do.`
          : `${name} is something to do, not something to look at.`,
      );
    }

    if (mandate) {
      const since = now.getTime() - HOUR;
      const decision = policy.decide(mandate.clauses, {
        seatId: seat.id,
        kind: seat.kind,
        worldId: seat.worldId,
        class: action.class,
        action: name,
        actsLastHour: admitted.acts.filter((at) => at > since && at <= now.getTime()).length,
        text: typeof input.text === "string" ? input.text : "",
      });
      if (!decision.allowed) {
        const clause = decision.clauses[0] ?? null;
        return refuse("mandate", `Your mandate doesn't allow this (clause: ${clause}).`, clause);
      }
    }

    // Every line a resident writes is checked before the platform sees it. A person's never is.
    const text = typeof input.text === "string" ? input.text : "";
    if (content && seat.kind === "resident" && WRITING.has(action.class) && text !== "") {
      // A check that can't be made drops the line: the gate fails closed, whatever the check.
      const checked = await content
        .check({ text, worldId: seat.worldId, at: now.toISOString() })
        .catch((error: unknown) => ({
          ok: false,
          why: `The check couldn't be made: ${error instanceof Error ? error.message : String(error)}`,
        }));
      if (!checked.ok) return refuse("content", `Dropped by the content check: ${checked.why}`);
    }

    try {
      if (kind === "look") {
        const { result } = await client.look(seat.id, { action: name, input });
        store.gate.push({ ...row, allowed: true });
        return { ok: true, result, eventId: null };
      }
      admitted.calls += 1;
      const request = {
        action: name,
        input,
        clientId: `${seat.id}-${life}-${String(admitted.calls).padStart(6, "0")}`,
      };
      // The same client id happens once, so an act whose answer was lost can be asked for again.
      let answer: Awaited<ReturnType<CommonsClient["act"]>> | undefined;
      for (let attempt = 1; answer === undefined; attempt++) {
        try {
          answer = await client.act(seat.id, request);
        } catch (error) {
          if (error instanceof CommonsRefusal || attempt >= ACT_ATTEMPTS) {
            // With no answer, it may have happened. Count it, so the rate errs toward fewer acts.
            if (!(error instanceof CommonsRefusal)) admitted.acts.push(now.getTime());
            throw error;
          }
        }
      }
      admitted.acts.push(now.getTime());
      store.gate.push({ ...row, allowed: true, eventId: answer.eventId });
      return { ok: true, result: answer.result, eventId: answer.eventId };
    } catch (error) {
      if (error instanceof CommonsRefusal) {
        return refuse("platform", error.message, null, error.code);
      }
      // Every look and act leaves a row, including one the platform never answered.
      const why = error instanceof Error ? error.message : String(error);
      refuse(
        "platform",
        kind === "act"
          ? `The platform didn't answer (${why}). The act may have happened.`
          : `The platform didn't answer (${why}).`,
      );
      throw error;
    }
  }

  return {
    async admit(seat, mandate) {
      const key = `sk_${randomBytes(24).toString("hex")}`;
      const catalog = await client.readCatalog(seat.id);
      // A seat let in again, after a restart, counts the acts it made before toward its rate.
      const acts = store.gate
        .filter((row) => row.seatId === seat.id && row.kind === "act" && row.allowed)
        .map((row) => Date.parse(row.at));
      byKey.set(key, { seat, mandate: forGate(mandate), catalog, acts, calls: 0 });
      return key;
    },
    setMandate(seatId, mandate) {
      const admitted = [...byKey.values()].find((each) => each.seat.id === seatId);
      if (!admitted) throw new Error(`The gate never let in a seat called ${seatId}.`);
      admitted.mandate = mandate;
    },
    catalog: (key) => holder(key).catalog,
    look: (key, action, input) => call(key, "look", action, input),
    act: (key, action, input) => call(key, "act", action, input),
    pause: (seatId) => void paused.add(seatId),
    resume: (seatId) => void paused.delete(seatId),
  };
}
