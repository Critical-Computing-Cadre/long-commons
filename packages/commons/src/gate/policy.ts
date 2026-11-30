import { checkParsePolicySet, isAuthorized } from "@cedar-policy/cedar-wasm/nodejs";
import { CommonClass, type SeatKind } from "@long-commons/contract";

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
  /** What it's writing, if the action has a text. Empty otherwise. */
  text: string;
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
 * is the resource, and the context carries `actionName`, `kind`, `actsLastHour`, and `text`.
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
          continue;
        }
        // It parses. Run it once for each class, to catch a misspelt name in the context.
        for (const tried of CommonClass.options) {
          const run = isAuthorized({
            principal: { type: "Seat", id: "check" },
            action: { type: "Action", id: tried },
            resource: { type: "World", id: "check" },
            context: { actionName: "check", kind: "resident", actsLastHour: 0, text: "" },
            policies: { staticPolicies: { [name]: policy } },
            entities: [],
          });
          const failed =
            run.type === "failure"
              ? run.errors[0]?.message
              : run.response.diagnostics.errors[0]?.error.message;
          if (failed !== undefined) {
            problems.push(`${name}: fails when it runs (${failed.split("\n")[0]})`);
            break;
          }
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
          text: request.text,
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
      // Cedar skips a policy that fails when it runs. A skipped forbid would let everything
      // through, so a clause that fails refuses, and is named.
      if (diagnostics.errors.length > 0) {
        return {
          allowed: false,
          clauses: [...new Set(diagnostics.errors.map((error) => error.policyId))].sort(),
        };
      }
      if (decision === "allow") return { allowed: true, clauses: [] };
      // A refusal's reasons are the forbid clauses that matched. None means nothing permitted it.
      return {
        allowed: false,
        clauses: diagnostics.reason.length > 0 ? [...diagnostics.reason].sort() : [NOT_PERMITTED],
      };
    },
  };
}
