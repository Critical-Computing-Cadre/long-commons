import { checkParsePolicySet, isAuthorized } from "@cedar-policy/cedar-wasm/nodejs";
import type { CommonClass, SeatKind } from "@long-commons/contract";

/** What a seat wants to do, as a mandate sees it. */
export interface PolicyRequest {
  seatId: string;
  kind: SeatKind;
  worldId: string;
  /** The common class. A clause names this, so a mandate works on any platform. */
  class: CommonClass;
  /** The platform's own name for the action. */
  action: string;
  /** How many things this seat did in the hour before, by the world's clock. */
  actsLastHour: number;
}

export interface PolicyDecision {
  allowed: boolean;
  /** On a refusal, the clauses that forbade it, or `not-permitted` when no clause allowed it. */
  clauses: string[];
}

/** Whatever decides if a mandate allows something. Cedar by default. */
export interface PolicyEngine {
  /** Problems with the clauses themselves. Each starts with its clause's name. */
  check(clauses: Record<string, string>): string[];
  decide(clauses: Record<string, string>, request: PolicyRequest): PolicyDecision;
}

export const NOT_PERMITTED = "not-permitted";

/**
 * Cedar, run in this process. A seat is the principal, the common class is the action, the world
 * is the resource, and the context carries `actionName`, `kind`, and `actsLastHour`.
 */
export function cedarEngine(): PolicyEngine {
  return {
    check(clauses) {
      const problems: string[] = [];
      for (const [name, policy] of Object.entries(clauses)) {
        const answer = checkParsePolicySet({ staticPolicies: { [name]: policy } });
        if (answer.type === "failure") {
          const first = answer.errors[0]?.message ?? "it isn't a Cedar policy";
          problems.push(`${name}: ${first.split("\n")[0]}`);
        }
      }
      return problems;
    },

    decide(clauses, request) {
      const answer = isAuthorized({
        principal: { type: "Seat", id: request.seatId },
        action: { type: "Action", id: request.class },
        resource: { type: "World", id: request.worldId },
        context: {
          actionName: request.action,
          kind: request.kind,
          actsLastHour: request.actsLastHour,
        },
        policies: { staticPolicies: clauses },
        entities: [],
      });
      if (answer.type === "failure") {
        throw new Error(
          `The mandate couldn't be read: ${answer.errors.map((error) => error.message).join("; ")}`,
        );
      }
      const { decision, diagnostics } = answer.response;
      if (decision === "allow") return { allowed: true, clauses: [] };
      // A refusal's reasons are the forbid clauses that matched. None means nothing permitted it.
      return {
        allowed: false,
        clauses: diagnostics.reason.length > 0 ? [...diagnostics.reason].sort() : [NOT_PERMITTED],
      };
    },
  };
}
