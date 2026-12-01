import type { FrozenPlan } from "../plan/load.ts";
import type { RunStore } from "../store.ts";
import type { Minds } from "../worlds/manager.ts";
import { forumResident, forumStandIn } from "./forum-script.ts";
import { objectorMind } from "./objector.ts";
import { plainScript } from "./plain-script.ts";
import { thresholdMind } from "./threshold.ts";

/**
 * Who plays a line's members when no model does. The forum scripts know the fake platform's
 * forum, and the plain script works from any catalog. A line with rules has its stand-ins follow
 * them, and objector residents are played by the objector script.
 */
export function scriptedMinds(frozen: FrozenPlan, store: RunStore): Minds {
  const fake = frozen.plan.community.platform === "fake";
  let minds: Minds = fake
    ? { resident: forumResident(), standIn: forumStandIn() }
    : { resident: plainScript(), standIn: plainScript() };
  const { rules, lines } = frozen;
  if (rules && lines) {
    minds = { ...minds, standIn: thresholdMind({ rules, lines, store }) };
    if (frozen.residents.script === "objector") {
      minds = {
        ...minds,
        resident: objectorMind({ lines, written: rules.written, comments: rules.asReply > 0 }),
      };
    }
  }
  return minds;
}
